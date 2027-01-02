import type { RouteTable } from '@server/core/router';
import { expectNull } from '@server/core/validate';
import {
  claimOcrCode,
  createOcrCode,
  listOcrComputers,
  publishOcrSnapshot,
  replyOcrCommand,
  sendOcrCommand,
} from './service';
import {
  validateOcrClaimInput,
  validateOcrCodeInput,
  validateOcrCommandInput,
  validateOcrPublishInput,
  validateOcrReplyInput,
} from './validate';

type OcrLinkMethod =
  | 'ocrLink.computers'
  | 'ocrLink.code'
  | 'ocrLink.claim'
  | 'ocrLink.publish'
  | 'ocrLink.reply'
  | 'ocrLink.command';

const VIEW_PERMISSION = { module: 'countrylock', level: 'view' } as const;

export function ocrLinkRoutes(): Pick<RouteTable, OcrLinkMethod> {
  return {
    'ocrLink.computers': {
      permission: VIEW_PERMISSION,
      validate: expectNull,
      handler: (_input, ctx) => listOcrComputers(ctx.user.email),
    },
    'ocrLink.code': {
      permission: VIEW_PERMISSION,
      validate: validateOcrCodeInput,
      handler: (input, ctx) => createOcrCode(ctx.env, ctx.user.email, input),
    },
    'ocrLink.claim': {
      permission: VIEW_PERMISSION,
      validate: validateOcrClaimInput,
      handler: (input, ctx) => claimOcrCode(ctx.env, ctx.user.email, input),
    },
    'ocrLink.publish': {
      permission: VIEW_PERMISSION,
      validate: validateOcrPublishInput,
      handler: (input, ctx) => publishOcrSnapshot(ctx.env, ctx.user.email, input),
    },
    'ocrLink.reply': {
      permission: VIEW_PERMISSION,
      validate: validateOcrReplyInput,
      handler: (input, ctx) => replyOcrCommand(ctx.env, ctx.user.email, input),
    },
    'ocrLink.command': {
      permission: VIEW_PERMISSION,
      validate: validateOcrCommandInput,
      handler: (input, ctx) => sendOcrCommand(ctx.env, ctx.user.email, input),
    },
  };
}
