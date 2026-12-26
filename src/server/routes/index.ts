import { Router } from 'express';
import { healthRouter } from './health.ts';
import { authRouter } from './auth.ts';
import { matchesRouter } from './matches.ts';
import { predictionsRouter } from './predictions.ts';
import { chatRouter } from './chat.ts';
import { assistantRouter } from './assistant.ts';
import { contractRouter } from './contract.ts';

export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(authRouter);
apiRouter.use(matchesRouter);
apiRouter.use(predictionsRouter);
apiRouter.use(chatRouter);
apiRouter.use(assistantRouter);
apiRouter.use(contractRouter);
