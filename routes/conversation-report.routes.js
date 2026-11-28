import express from 'express';
import { getConversationReport, getResponseTimeReport } from '../controllers/conversation-report.controller.js';
import { authenticate } from '../middlewares/auth.js';
import { requireSubscription, requirePlanFeature } from '../middlewares/plan-permission.js';
import { checkPermission } from '../middlewares/permission.js';

const router = express.Router();
router.use(authenticate, requireSubscription, requirePlanFeature('analytics'));
router.get('/conversations', checkPermission('manage.conversations'), getConversationReport);
router.get('/response-times', checkPermission('manage.conversations'), getResponseTimeReport);

export default router;
