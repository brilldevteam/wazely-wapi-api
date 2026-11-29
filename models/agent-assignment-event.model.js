import mongoose from 'mongoose';

const agentAssignmentEventSchema = new mongoose.Schema({
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  contact_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact', required: true, index: true },
  chat_assignment_id: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatAssignment', default: null },
  agent_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  team_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', default: null, index: true },
  source: { type: String, enum: ['automatic', 'automation', 'manual', 'transfer', 'queue'], default: 'automatic' }
}, {
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  collection: 'agent_assignment_events'
});

agentAssignmentEventSchema.index({ user_id: 1, created_at: -1 });
agentAssignmentEventSchema.index({ user_id: 1, agent_id: 1, created_at: -1 });

export default mongoose.model('AgentAssignmentEvent', agentAssignmentEventSchema);
