import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  GLOSSARY_MAX_CHARS,
  GLOSSARY_MAX_TERMS,
  GLOSSARY_SCHEMA_MAX_LENGTH,
  TERM_ID_PATTERN_SOURCE,
  type GlossaryResponse,
  type TermInput,
} from '../../shared/glossary.js';
import type { ApiErrorCode } from '../../shared/contracts.js';
import type { AppLogger } from '../logger.js';
import type { GlossaryService, MutationResult } from '../glossary/service.js';
import { GlossaryStoreError } from '../glossary/store.js';
import type { TokenBucketLimiter } from './rateLimit.js';

/** Plan §2.2–§2.5: the four glossary endpoints. No login (FR-050); same-origin and rate limits apply. */
export interface GlossaryRouteDeps {
  service: GlossaryService;
  logger: AppLogger;
  readLimiter: TokenBucketLimiter;
  writeLimiter: TokenBucketLimiter;
  /** Same-origin guard for GET (TD-1017). */
  isSameOriginRead: (request: FastifyRequest) => boolean;
  /** Same-origin guard for writes (TD-010). */
  isSameOrigin: (request: FastifyRequest) => boolean;
  enforceLimit: (limiter: TokenBucketLimiter, request: FastifyRequest, reply: FastifyReply) => boolean;
  sendError: (reply: FastifyReply, status: number, error: ApiErrorCode) => FastifyReply;
}

const termText = { type: 'string', maxLength: GLOSSARY_SCHEMA_MAX_LENGTH } as const;
const termBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['source', 'target'],
  properties: { source: termText, target: termText },
} as const;
const idParamsSchema = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', pattern: TERM_ID_PATTERN_SOURCE } },
} as const;

export function registerGlossaryRoutes(app: FastifyInstance, deps: GlossaryRouteDeps): void {
  const { service, logger, sendError } = deps;

  const guard =
    (check: (request: FastifyRequest) => boolean) => async (request: FastifyRequest, reply: FastifyReply) => {
      if (!check(request)) return sendError(reply, 403, 'forbidden_origin');
    };

  const storeFailure = (request: FastifyRequest, reply: FastifyReply, err: unknown): FastifyReply => {
    if (!(err instanceof GlossaryStoreError)) throw err;
    logger.warn('upstream_error', 'glossary store error', {
      reqId: request.id,
      route: request.routeOptions.url,
      upstream: 'glossary-store',
      upstreamStatus: err.upstreamStatus,
      errorCode: err.errorCode,
    });
    return sendError(reply, 502, 'upstream_unavailable');
  };

  const sendMutation = (reply: FastifyReply, result: MutationResult, okStatus: number): FastifyReply => {
    reply.header('Cache-Control', 'no-store');
    if (result.ok) {
      const body = result.term ? { term: result.term, terms: result.terms } : { terms: result.terms };
      return reply.code(okStatus).send(body);
    }
    switch (result.error) {
      case 'invalid_term':
        return reply.code(400).send({ error: result.error, problems: result.problems });
      case 'duplicate_source':
        return reply.code(409).send({ error: result.error, conflictId: result.conflictId, terms: result.terms });
      case 'glossary_full':
        return reply.code(409).send({ error: result.error, terms: result.terms });
      case 'term_not_found':
        return reply.code(404).send({ error: result.error, terms: result.terms });
    }
  };

  app.get('/api/glossary', { onRequest: guard(deps.isSameOriginRead) }, async (request, reply) => {
    if (!deps.enforceLimit(deps.readLimiter, request, reply)) return reply;
    try {
      const terms = await service.list();
      const body: GlossaryResponse = { terms, maxTerms: GLOSSARY_MAX_TERMS, maxChars: GLOSSARY_MAX_CHARS };
      reply.header('Cache-Control', 'no-store');
      return body;
    } catch (err) {
      return storeFailure(request, reply, err);
    }
  });

  app.post<{ Body: TermInput }>(
    '/api/glossary/terms',
    { onRequest: guard(deps.isSameOrigin), schema: { body: termBodySchema } },
    async (request, reply) => {
      if (!deps.enforceLimit(deps.writeLimiter, request, reply)) return reply;
      try {
        return sendMutation(reply, await service.create(request.body), 201);
      } catch (err) {
        return storeFailure(request, reply, err);
      }
    },
  );

  app.put<{ Body: TermInput; Params: { id: string } }>(
    '/api/glossary/terms/:id',
    { onRequest: guard(deps.isSameOrigin), schema: { body: termBodySchema, params: idParamsSchema } },
    async (request, reply) => {
      if (!deps.enforceLimit(deps.writeLimiter, request, reply)) return reply;
      try {
        return sendMutation(reply, await service.update(request.params.id, request.body), 200);
      } catch (err) {
        return storeFailure(request, reply, err);
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/glossary/terms/:id',
    { onRequest: guard(deps.isSameOrigin), schema: { params: idParamsSchema } },
    async (request, reply) => {
      if (!deps.enforceLimit(deps.writeLimiter, request, reply)) return reply;
      try {
        return sendMutation(reply, await service.remove(request.params.id), 200);
      } catch (err) {
        return storeFailure(request, reply, err);
      }
    },
  );
}
