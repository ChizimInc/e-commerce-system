import { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import { principalOf } from '../../../../infrastructure/http/authentication';
import { idParamsSchema } from '../../../../infrastructure/http/common-schemas';
import type { CommandRecord } from '../../domain/CommandRecord';
import type { AdminCommands, CommandHistoryPage } from '../../ports/in/AdminCommands';
import {
  commandRequestSchema,
  listCommandsQuerySchema,
  type commandHistoryResponseSchema,
  type commandRecordResponseSchema,
} from './admin.schemas';

export interface AdminRouterDependencies {
  readonly commands: AdminCommands;
  /** Toate rutele `/admin/*` cer rolul ADMIN (401 fara token, 403 pentru CUSTOMER). */
  readonly requireAdmin: RequestHandler;
}

export function toCommandResponse(
  record: CommandRecord,
): z.infer<typeof commandRecordResponseSchema> {
  return {
    id: record.id,
    type: record.type,
    actorId: record.actorId,
    params: record.params,
    reversible: record.reversible,
    status: record.status,
    result: record.result,
    error: record.error && { ...record.error },
    executedAt: record.executedAt.toISOString(),
    finishedAt: record.finishedAt?.toISOString() ?? null,
    undone: record.undoneAt !== null,
    undoneAt: record.undoneAt?.toISOString() ?? null,
    undoneBy: record.undoneBy,
    undoResult: record.undoResult,
  };
}

function toHistoryResponse(page: CommandHistoryPage): z.infer<typeof commandHistoryResponseSchema> {
  return {
    items: page.items.map(toCommandResponse),
    total: page.total,
    limit: page.limit,
    offset: page.offset,
  };
}

/** Adaptor inbound REST pentru comenzile de administrare (Command): executa, istoric auditabil, anulare. */
export function createAdminRouter({ commands, requireAdmin }: AdminRouterDependencies): Router {
  const router = Router();
  router.use('/admin', requireAdmin);

  router.post('/admin/commands', async (req, res) => {
    const request = commandRequestSchema.parse(req.body);
    res.status(201).json(toCommandResponse(await commands.execute(principalOf(req), request)));
  });

  router.get('/admin/commands', async (req, res) => {
    const query = listCommandsQuerySchema.parse(req.query);
    res.json(toHistoryResponse(await commands.history(principalOf(req), query)));
  });

  router.post('/admin/commands/undo-last', async (req, res) => {
    res.json(toCommandResponse(await commands.undoLast(principalOf(req))));
  });

  router.post('/admin/commands/:id/undo', async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    res.json(toCommandResponse(await commands.undo(principalOf(req), id)));
  });

  return router;
}
