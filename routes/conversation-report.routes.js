import express from 'express';
import { exportReport, getAgentPerformanceReport, getConversationReport, getResponseTimeReport, getSupervisorLiveView } from '../controllers/conversation-report.controller.js';
import { authenticate } from '../middlewares/auth.js';
import { requireSubscription, requirePlanFeature } from '../middlewares/plan-permission.js';
import { checkPermission } from '../middlewares/permission.js';

const router = express.Router();
export const requireNonAgent = (req, res, next) => {
  if (req.user.role === 'agent' || req.user.role_id?.name === 'agent') {
    return res.status(403).json({ success: false, error: 'Supervisor access is required' });
  }
  return next();
};
router.use(authenticate, requireSubscription, requirePlanFeature('analytics'));
router.get('/conversations', requireNonAgent, checkPermission('manage.conversations'), getConversationReport);
router.get('/response-times', requireNonAgent, checkPermission('manage.conversations'), getResponseTimeReport);
router.get('/agent-performance', requireNonAgent, checkPermission('manage.conversations'), getAgentPerformanceReport);
router.get('/supervisor-live', checkPermission('view.supervisor_live'), getSupervisorLiveView);
router.get('/:report/export', requireNonAgent, checkPermission('manage.conversations'), exportReport);

export default router;
