import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../db.js';
import { readState } from '../model.js';

export type {
  CommentDto,
  CommentTargetType,
  DishDto,
  DishProductLinkDto,
  DishStatus,
  MemberDto,
  ProductDto,
  ProductStatus,
  StatePayload,
} from '../model.js';
export { readState } from '../model.js';

export interface StateRoutesOptions {
  db: Db;
}

export const stateRoutes: FastifyPluginAsync<StateRoutesOptions> = async (app, opts) => {
  app.get('/api/state', async (_request, reply) => {
    // Реалтайма нет: клиент опрашивает endpoint, кэш только мешает.
    reply.header('cache-control', 'no-store');
    return readState(opts.db);
  });
};
