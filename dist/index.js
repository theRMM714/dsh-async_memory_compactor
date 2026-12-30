import { randomUUID } from 'node:crypto';
import { Context } from '@deepseek-ai/cordis';
import { brandString } from '@deepseek-ai/dsh-brand';
import { CompactionEngine, ManualCompactionError, } from '@deepseek-ai/dsh-compaction';
import { CONTEXT_WINDOW_EXCEEDED_CODE, LlmError } from '@deepseek-ai/dsh-llm';
import { Config as ConfigSchema, readConfigSource, resolveConfig, resolvePolicy } from './config.js';
import { clearHostConfig, publishCoveredPresets, publishHostState, readHostConfig, } from './host-state.js';
import { MemoryJob } from './job.js';
import { asFailure, commitCheckpoint, } from './transaction.js';
import { readSystemHead, selectExplicitRange, selectRange, } from './selection.js';
const MAX_OVERFLOW_RETRIES = 1;
function isHostCompactionRealm(ctx) {
    return ctx[Context.isolate].compaction === ctx[Context.root][Context.isolate].compaction;
}
/** The destination request envelope when a step selects a different provider or model. */
function switchedHeader(previous, selection) {
    if (previous === undefined || previous.config.provider.length === 0 || previous.config.model.length === 0) {
        return undefined;
    }
    if (previous.config.provider === selection.provider && previous.config.model === selection.model) {
        return undefined;
    }
    const config = { ...previous.config, ...selection };
    if (selection.reasoningEffort === undefined)
        delete config.reasoningEffort;
    if (previous.adapterDefaults?.maxTokens === true)
        delete config.maxTokens;
    const header = { ...previous, config };
    delete header.adapterDefaults;
    return header;
}
/**
 * Compaction service provider with an asynchronous pressure path. Automatic
 * pressure forks a hidden memory child in the background; manual `/compact`,
 * overflow recovery, and explicit ranges complete synchronously.
 */
export default class AsyncMemoryCompactor extends CompactionEngine {
    static inject = ['agents', 'sessions', 'sessionData', 'llm', 'tokenMeter'];
    static Config = ConfigSchema;
    configSource;
    hostPlane;
    /** Per-instance owner marker for comparing through Cordis service proxies. */
    compactorOwner = Symbol('async-memory-compactor');
    jobsByParent = new Map();
    jobsByChild = new Map();
    warnedTargets = new Set();
    overflowRetries = new WeakMap();
    constructor(ctx, config = {}) {
        super(ctx);
        this.configSource = config;
        this.hostPlane = isHostCompactionRealm(this.ctx);
        const resolved = resolveConfig(readConfigSource(config));
        if (this.hostPlane) {
            const root = this.ctx[Context.root];
            publishHostState(root, this, config, resolved.coveredPresets);
            this.ctx.effect(() => () => {
                clearHostConfig(root, this);
            }, 'async-memory-compactor host settings');
            this.ctx.on('loader/volatile-update', (paths) => {
                if (!paths.some(path => path[0] === 'coveredPresets'))
                    return;
                try {
                    publishCoveredPresets(root, this, resolveConfig(readConfigSource(config)).coveredPresets);
                }
                catch (error) {
                    this.ctx.logger.warn(`async-memory-compactor: preset coverage was not updated: ${error instanceof Error ? error.message : String(error)}`);
                }
            });
            this.ctx.inject(['settings'], (child) => {
                child.effect(() => child.settings.configure({ auto: false }, this.ctx.fiber));
            });
        }
        this.ctx.on('agent/pre-step', async ({ agent, signal, modelSelection }, next) => {
            if (signal.aborted || !this.isEligible(agent.session))
                return next();
            if (this.hasPresetCompaction(agent))
                return next();
            try {
                const job = this.jobsByParent.get(agent.session.id);
                if (job !== undefined) {
                    if (job.status === 'ready') {
                        await this.commitJobToMain(job, agent.session, 'automatic');
                    }
                    else if (job.status === 'failed' || job.status === 'done') {
                        await this.finishJob(job);
                    }
                }
            }
            catch (error) {
                this.ctx.logger.warn(`async-memory-compactor: automatic compaction skipped: ${error instanceof Error ? error.message : String(error)}`);
            }
            const switched = switchedHeader(agent.session.requestHeader(), modelSelection);
            if (switched !== undefined) {
                const active = this.jobsByParent.get(agent.session.id);
                if (active !== undefined)
                    await this.discardJob(active, 'model switch');
                try {
                    await this.compactForHeader(agent, switched, signal);
                }
                catch (error) {
                    signal.throwIfAborted();
                    throw new LlmError(`Cannot switch to ${modelSelection.provider}/${modelSelection.model}: `
                        + `context compaction failed: ${error instanceof Error ? error.message : String(error)}. `
                        + 'The previous request model is preserved; retry or select a model with a larger context window.', 'MODEL_SWITCH_COMPACTION_FAILED', { cause: error });
                }
                return next();
            }
            if (!this.jobsByParent.has(agent.session.id)) {
                try {
                    await this.startAutomaticJob(agent, signal);
                }
                catch (error) {
                    this.ctx.logger.warn(`async-memory-compactor: automatic compaction skipped: ${error instanceof Error ? error.message : String(error)}`);
                }
            }
            return next();
        });
        this.ctx.on('agent/request-finish', async ({ agent, reason, signal }, next) => {
            const overflowed = (reason.kind === 'error' || reason.kind === 'aborted')
                && reason.failure.code === CONTEXT_WINDOW_EXCEEDED_CODE;
            if (!overflowed || signal.aborted) {
                return next();
            }
            if (!this.isEligible(agent.session))
                return next();
            if (this.hasPresetCompaction(agent))
                return next();
            const retries = this.overflowRetries.get(agent) ?? 0;
            if (retries >= MAX_OVERFLOW_RETRIES)
                return next();
            try {
                const existing = this.jobsByParent.get(agent.session.id);
                if (existing !== undefined)
                    await this.discardJob(existing, 'overflow recovery');
                const result = await this.compactIfNeeded(agent, 'context-overflow', signal);
                if (result !== null) {
                    this.overflowRetries.set(agent, retries + 1);
                    return { kind: 'retry' };
                }
            }
            catch (error) {
                this.ctx.logger.warn(`async-memory-compactor: overflow recovery failed: ${error instanceof Error ? error.message : String(error)}`);
            }
            return next();
        });
        this.ctx.on('agent/disposed', ({ agent }) => {
            const job = this.jobsByParent.get(agent.id);
            if (job !== undefined) {
                void this.discardJob(job, 'parent session disposed');
            }
        });
        const cancelForSessions = async (sessionIds, reason) => {
            const jobs = new Set();
            for (const sessionId of sessionIds) {
                const parentJob = this.jobsByParent.get(sessionId);
                if (parentJob !== undefined)
                    jobs.add(parentJob);
                const childJob = this.jobsByChild.get(sessionId);
                if (childJob !== undefined)
                    jobs.add(childJob);
            }
            await Promise.all([...jobs].map(job => this.discardJob(job, reason)));
        };
        this.ctx.on('workspace/session-stop', async ({ sessionIds }) => {
            await cancelForSessions(sessionIds, 'session stopped');
        });
        this.ctx.on('workspace/session-archived', ({ sessionId }) => {
            void cancelForSessions([sessionId], 'session archived');
        });
        this.ctx.on('session/event', (session, event) => {
            if (event.type !== 'assistant/message')
                return;
            const agent = this.ctx.agents.get(session.id);
            if (agent !== undefined)
                this.overflowRetries.delete(agent);
        });
        this.ctx.effect(() => async () => {
            const jobs = [...new Set(this.jobsByParent.values())];
            await Promise.allSettled(jobs.map(job => this.discardJob(job, 'plugin unloaded')));
        }, 'async-memory-compactor jobs');
    }
    /**
     * Preset-scoped instances use the host row's settings so one profile config
     * governs every agent plane. Without a host instance they fall back to their
     * own row config.
     */
    get currentConfig() {
        const source = this.hostPlane
            ? this.configSource
            : readHostConfig(this.ctx) ?? this.configSource;
        return resolveConfig(readConfigSource(source));
    }
    isEligible(session) {
        // Memory children are side sessions. Delegated subagents keep the compaction
        // backend of their own preset and must not be skipped by their origin.
        if (this.jobsByChild.has(session.id))
            return false;
        return session.header.origin !== 'side';
    }
    /**
     * Preset-scoped compaction groups own their own backend on the agent plane.
     * A host-level instance stays available for preset-free sessions, but it must
     * not add a second automatic compactor to an agent that already has one.
     */
    hasPresetCompaction(agent) {
        const presets = this.ctx.get('agentPresets');
        if (presets === undefined)
            return false;
        const effective = presets.serviceFor(agent, 'compaction');
        if (effective === undefined)
            return false;
        // Cordis exposes service instances through proxies; compare an owner marker
        // stored on the instance rather than object identity.
        const owner = effective.compactorOwner;
        return owner !== this.compactorOwner;
    }
    async resolvePressurePolicy(header, signal) {
        const { provider, model } = header.config;
        if (provider.length === 0 || model.length === 0) {
            throw new Error('the routed request has no complete provider/model');
        }
        const info = await this.ctx.llm.resolveModelInfo(provider, model, signal);
        const windowTokens = info.context?.contextWindow;
        if (windowTokens === undefined) {
            throw new Error(`no context capacity is declared for ${provider}/${model}`);
        }
        const outputReserve = header.config.maxTokens ?? info.defaultMaxTokens ?? 0;
        return resolvePolicy(this.currentConfig, windowTokens, outputReserve);
    }
    policyKey(header) {
        return `${header.config.provider}/${header.config.model}`;
    }
    warnPolicy(header, error) {
        const key = this.policyKey(header);
        if (this.warnedTargets.has(key))
            return;
        this.warnedTargets.add(key);
        this.ctx.logger.warn(`async-memory-compactor: automatic compaction is unavailable for ${key}: `
            + (error instanceof Error ? error.message : String(error)));
    }
    async startAutomaticJob(agent, signal) {
        const header = agent.session.requestHeader();
        if (header === undefined)
            return;
        let policy;
        try {
            policy = await this.resolvePressurePolicy(header, signal);
        }
        catch (error) {
            this.warnPolicy(header, error);
            return;
        }
        const systemHead = await readSystemHead(agent.session);
        const measurement = this.ctx.tokenMeter.measure(agent.session);
        if (measurement.totalTokens < policy.thresholdTokens)
            return;
        let range;
        try {
            range = selectRange(agent.session, measurement, policy.retainTokens, systemHead);
        }
        catch (error) {
            this.warnPolicy(header, error);
            return;
        }
        if (range === null)
            return;
        const job = this.beginJob({
            parentSession: agent.session,
            parentAgent: agent,
            range,
            routeOptions: agent.options,
        });
        void job.launch();
    }
    /**
     * Bring history below the destination route's threshold before a model
     * switch. This path must finish before the step can proceed, so it uses the
     * same child protocol synchronously instead of the background pressure path.
     */
    async compactForHeader(agent, header, signal) {
        const policy = await this.resolvePressurePolicy(header, signal);
        const session = agent.session;
        let result = null;
        for (let attempt = 0; attempt <= 1; attempt += 1) {
            const systemHead = await readSystemHead(session);
            const measurement = this.ctx.tokenMeter.measure(session, header);
            if (measurement.totalTokens < policy.thresholdTokens)
                return result;
            const range = selectRange(session, measurement, policy.retainTokens, systemHead);
            if (range === null) {
                throw new Error('no safe compaction range can reduce context below the destination model threshold');
            }
            const job = this.beginJob({
                parentSession: session,
                parentAgent: agent,
                range,
                routeOptions: agent.options,
            });
            result = await this.commitJobToMain(job, session, 'automatic', signal, header);
        }
        const remaining = this.ctx.tokenMeter.measure(session, header).totalTokens;
        if (remaining < policy.thresholdTokens)
            return result;
        throw new Error(`context is still above the destination model threshold after compaction (${remaining} >= ${policy.thresholdTokens})`);
    }
    beginJob(params) {
        const job = new MemoryJob({
            ctx: this.ctx,
            tokenMeter: this.ctx.tokenMeter,
            parentSession: params.parentSession,
            ...(params.parentAgent === undefined ? {} : { parentAgent: params.parentAgent }),
            range: params.range,
            ...(params.sourceCommandId === undefined ? {} : { sourceCommandId: params.sourceCommandId }),
            routeOptions: params.routeOptions,
            compactionId: brandString(randomUUID()),
            maxCompressedTokens: this.currentConfig.maxCompressedTokens,
            debugPersistFork: this.currentConfig.debugPersistFork,
        });
        this.jobsByParent.set(job.parentSessionId, job);
        this.jobsByChild.set(job.childSessionId, job);
        return job;
    }
    removeJob(job) {
        if (this.jobsByParent.get(job.parentSessionId) === job) {
            this.jobsByParent.delete(job.parentSessionId);
        }
        if (this.jobsByChild.get(job.childSessionId) === job) {
            this.jobsByChild.delete(job.childSessionId);
        }
    }
    async finishJob(job) {
        await job.release();
        this.removeJob(job);
    }
    async discardJob(job, reason) {
        if (job.status === 'starting' || job.status === 'running') {
            await job.stop(reason);
        }
        else {
            await job.release();
        }
        this.removeJob(job);
    }
    async commitJobToMain(job, session, mode, signal, measurementHeader) {
        const onAbort = () => { void job.stop('memory compaction cancelled'); };
        if (signal !== undefined) {
            signal.addEventListener('abort', onAbort, { once: true });
        }
        try {
            await job.launch();
            if (signal?.aborted === true) {
                throw new ManualCompactionError('cancelled', 'compaction was cancelled');
            }
            if (job.status !== 'ready' || job.accepted === undefined) {
                throw asFailure(job.failure ?? new Error('memory compaction did not produce a checkpoint'));
            }
            const accepted = job.accepted;
            const result = await commitCheckpoint({
                session,
                tokenMeter: this.ctx.tokenMeter,
                range: job.range,
                summaryBlocks: accepted.summaryBlocks,
                framedBlocks: accepted.framedBlocks,
                provider: job.route.provider,
                model: job.route.model,
                compactionId: job.compactionId,
                ...(job.sourceCommandId === undefined ? {} : { sourceCommandId: job.sourceCommandId }),
                mode,
                ...(measurementHeader === undefined ? {} : { measurementHeader }),
                maxCompressedTokens: job.maxCompressedTokens,
            });
            if (mode === 'manual') {
                try {
                    await this.ctx.sessions.flush(session);
                }
                catch (error) {
                    throw new ManualCompactionError('persistence', 'compaction finished, but the session could not be saved', { cause: error });
                }
            }
            return result;
        }
        finally {
            if (signal !== undefined)
                signal.removeEventListener('abort', onAbort);
            await this.finishJob(job);
        }
    }
    async compactIfNeeded(agentContext, trigger, signal) {
        signal.throwIfAborted();
        if (this.jobsByParent.has(agentContext.session.id)) {
            throw new ManualCompactionError('busy', 'a compaction task is already active for this session');
        }
        const session = agentContext.session;
        const parentAgent = this.ctx.agents.get(session.id);
        let range;
        if (trigger === 'pressure') {
            const header = session.requestHeader();
            if (header === undefined)
                return null;
            const policy = await this.resolvePressurePolicy(header, signal);
            const systemHead = await readSystemHead(session);
            const measurement = this.ctx.tokenMeter.measure(session);
            if (measurement.totalTokens < policy.thresholdTokens)
                return null;
            range = selectRange(session, measurement, policy.retainTokens, systemHead);
        }
        else {
            const systemHead = await readSystemHead(session);
            const measurement = this.ctx.tokenMeter.measure(session);
            range = selectRange(session, measurement, 0, systemHead);
        }
        if (range === null)
            return null;
        const job = this.beginJob({
            parentSession: session,
            ...(parentAgent === undefined ? {} : { parentAgent }),
            range,
            routeOptions: agentContext.options,
        });
        return await this.commitJobToMain(job, session, 'automatic', signal);
    }
    async compactNow(agentContext, signal, sourceCommandId) {
        signal.throwIfAborted();
        if (this.jobsByParent.has(agentContext.session.id)) {
            throw new ManualCompactionError('busy', 'a compaction task is already active for this session');
        }
        let started = false;
        try {
            return await agentContext.runMaintenance(async (maintenanceSignal) => {
                started = true;
                const operationSignal = AbortSignal.any([maintenanceSignal, signal]);
                const session = agentContext.session;
                if (this.jobsByParent.has(session.id)) {
                    throw new ManualCompactionError('busy', 'a compaction task is already active for this session');
                }
                const parentAgent = this.ctx.agents.get(session.id);
                const systemHead = await readSystemHead(session);
                const measurement = this.ctx.tokenMeter.measure(session);
                const range = selectRange(session, measurement, 0, systemHead);
                if (range === null)
                    return null;
                const job = this.beginJob({
                    parentSession: session,
                    ...(parentAgent === undefined ? {} : { parentAgent }),
                    range,
                    ...(sourceCommandId === undefined ? {} : { sourceCommandId }),
                    routeOptions: agentContext.options,
                });
                return await this.commitJobToMain(job, session, 'manual', operationSignal);
            });
        }
        catch (error) {
            if (error instanceof ManualCompactionError)
                throw error;
            if (!started) {
                throw new ManualCompactionError('busy', 'manual compaction requires an idle agent with no waking queued work', { cause: error });
            }
            if (signal.aborted) {
                throw new ManualCompactionError('cancelled', 'manual compaction was cancelled', { cause: error });
            }
            throw asFailure(error);
        }
    }
    async compactRegion(start, end, agentContext, signal) {
        signal?.throwIfAborted();
        const session = agentContext.session;
        if (this.jobsByParent.has(session.id)) {
            throw new ManualCompactionError('busy', 'a compaction task is already active for this session');
        }
        const turn = this.ctx.agents.turnBoundaryOf(session);
        if (turn.openTurnStartSeq === null) {
            throw new Error('compactRegion: no open turn — automatic compaction events must be enclosed in a turn');
        }
        const parentAgent = this.ctx.agents.get(session.id);
        const systemHead = await readSystemHead(session);
        const measurement = this.ctx.tokenMeter.measure(session);
        const range = selectExplicitRange(session, measurement, start, end, systemHead);
        const job = this.beginJob({
            parentSession: session,
            ...(parentAgent === undefined ? {} : { parentAgent }),
            range,
            routeOptions: agentContext.options,
        });
        return await this.commitJobToMain(job, session, 'automatic', signal);
    }
}
//# sourceMappingURL=index.js.map