import express from 'express';
import { transformMessage, suggestReply, getSupportedLanguages } from '../controllers/ai-assistance.controller.js';
import { authenticate } from '../middlewares/auth.js';
import { checkPlanLimit } from '../middlewares/plan-permission.js'
import { checkPermission } from '../middlewares/permission.js';
import { requireSubscription } from '../middlewares/plan-permission.js';
const router = express.Router();

router.use(authenticate);
router.use(requireSubscription);
router.use(checkPlanLimit('ai_prompts'));


// Anyone permitted to manage workspace conversations can translate a draft or
// incoming message. The workspace owner keeps control of the AI configuration.
router.post('/transform', checkPermission('manage.conversations'), transformMessage);
router.post('/suggest-reply', checkPermission('create.ai_prompts'), suggestReply);

router.get('/languages', checkPermission('view.languages'), getSupportedLanguages);

export default router;
