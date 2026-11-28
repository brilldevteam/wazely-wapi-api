import mongoose from 'mongoose';

const chatTransferSchema = new mongoose.Schema({
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  contact_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact', required: true, index: true },
  chat_assignment_id: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatAssignment', default: null },
  whatsapp_phone_number_id: { type: String, required: true, index: true },
  from_agent_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  from_team_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', default: null },
  to_agent_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  to_team_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', default: null },
  transferred_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  destination_type: { type: String, enum: ['agent', 'team'], required: true },
  status: { type: String, enum: ['assigned', 'queued'], required: true },
  note: { type: String, trim: true, maxlength: 500, default: null }
}, {
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  collection: 'chat_transfers'
});

chatTransferSchema.index({ user_id: 1, created_at: -1 });
chatTransferSchema.index({ user_id: 1, to_agent_id: 1, created_at: -1 });

export default mongoose.model('ChatTransfer', chatTransferSchema);
