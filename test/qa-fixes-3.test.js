import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { AIModel, ChatAssignment, User, UserSetting, Workspace } from '../models/index.js';
import { suggestReply } from '../controllers/ai-assistance.controller.js';
import { agentOwnsConversation } from '../controllers/chat.controller.js';
import { workspaceScope } from '../controllers/conversation-report.controller.js';
import { requireNonAgent } from '../routes/conversation-report.routes.js';

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});

test('suggestReply uses the workspace owner configuration for owners and agents without exposing the API key', async () => {
  const databaseName = `wapi_qa3_ai_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'AI owner', email: 'qa3-ai-owner@test.local' });
    const agent = await User.create({ name: 'AI agent', email: 'qa3-ai-agent@test.local', created_by: owner._id });
    const modelId = new mongoose.Types.ObjectId();
    await AIModel.collection.insertOne({
      _id: modelId,
      name: `qa3-model-${Date.now()}`,
      display_name: 'QA model',
      provider: 'custom',
      model_id: 'qa-model',
      api_endpoint: 'http://127.0.0.1/never-called',
      capabilities: { reply_suggestion: true },
      status: 'active',
      deleted_at: null
    });
    await UserSetting.create({ user_id: owner._id, ai_model: modelId, api_key: 'owner-only-secret' });

    for (const user of [
      { id: owner._id, _id: owner._id, role: 'user' },
      { id: agent._id, _id: agent._id, owner_id: owner._id, role: 'agent' }
    ]) {
      const calls = [];
      const res = response();
      await suggestReply({
        user,
        body: { conversation: 'Can you help?', count: 2 },
        app: { locals: { callAIModel: async (...args) => { calls.push(args); return '["Yes", "Certainly"]'; } } }
      }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(String(calls[0][0]), String(owner._id));
      assert.equal(calls[0][2], 'owner-only-secret');
      assert.deepEqual(res.body.data.suggestedReplies, ['Yes', 'Certainly']);
      assert.equal(JSON.stringify(res.body).includes('owner-only-secret'), false);
      assert.equal(Object.hasOwn(res.body.data, 'api_key'), false);
    }
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('suggestReply hides provider and runtime error details from users', async () => {
  const databaseName = `wapi_qa3_ai_error_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'AI error owner', email: 'qa3-ai-error@test.local' });
    const modelId = new mongoose.Types.ObjectId();
    await AIModel.collection.insertOne({ _id: modelId, name: `qa3-error-${Date.now()}`, display_name: 'QA error model', provider: 'custom', model_id: 'qa-error', api_endpoint: 'http://127.0.0.1/never-called', capabilities: { reply_suggestion: true }, status: 'active', deleted_at: null });
    await UserSetting.create({ user_id: owner._id, ai_model: modelId, api_key: 'hidden-secret' });
    const res = response();
    const originalError = console.error;
    console.error = () => {};
    try {
      await suggestReply({ user: { id: owner._id }, body: { conversation: 'Hello' }, app: { locals: { callAIModel: async () => { throw new ReferenceError('private technical detail'); } } } }, res);
    } finally {
      console.error = originalError;
    }
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { success: false, message: 'Could not generate suggestions. Please try again.' });
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('requireNonAgent denies agents and allows owner and admin roles', () => {
  for (const user of [{ role: 'agent' }, { role: 'user', role_id: { name: 'agent' } }]) {
    const res = response();
    let nextCalled = false;
    requireNonAgent({ user }, res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 403);
    assert.equal(nextCalled, false);
  }
  for (const role of ['user', 'admin']) {
    const res = response();
    let nextCalled = false;
    requireNonAgent({ user: { role } }, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, 200);
  }
});

test('reopen ownership follows the latest assignment rather than an older solved assignment', async () => {
  const databaseName = `wapi_qa3_reopen_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'Assignment owner', email: 'qa3-assignment-owner@test.local' });
    const agentA = await User.create({ name: 'Agent A', email: 'qa3-agent-a@test.local', created_by: owner._id });
    const agentB = await User.create({ name: 'Agent B', email: 'qa3-agent-b@test.local', created_by: owner._id });
    const old = await ChatAssignment.create({ sender_number: '10001', receiver_number: 'business', agent_id: agentA._id, assigned_by: owner._id, whatsapp_phone_number_id: 'phone', is_solved: true });
    await ChatAssignment.updateOne({ _id: old._id }, { updated_at: new Date('2026-01-01T00:00:00Z') }, { timestamps: false });
    const latest = await ChatAssignment.create({ sender_number: '10001', receiver_number: 'business', agent_id: agentB._id, assigned_by: owner._id, whatsapp_phone_number_id: 'phone', is_solved: true });
    await ChatAssignment.updateOne({ _id: latest._id }, { updated_at: new Date('2026-02-01T00:00:00Z') }, { timestamps: false });
    assert.equal(await agentOwnsConversation(agentA._id, { phone_number: '10001' }, 'phone', true), false);
    assert.equal(await agentOwnsConversation(agentB._id, { phone_number: '10001' }, 'phone', true), true);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('workspaceScope includes legacy null-workspace data only for the oldest workspace', async () => {
  const databaseName = `wapi_qa3_workspace_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const owner = await User.create({ name: 'Workspace owner', email: 'qa3-workspace-owner@test.local' });
    const foreign = await User.create({ name: 'Foreign owner', email: 'qa3-workspace-foreign@test.local' });
    const oldest = await Workspace.create({ user_id: owner._id, name: 'Oldest' });
    const newest = await Workspace.create({ user_id: owner._id, name: 'Newest' });
    const foreignWorkspace = await Workspace.create({ user_id: foreign._id, name: 'Foreign' });
    await Workspace.updateOne({ _id: oldest._id }, { createdAt: new Date('2026-01-01T00:00:00Z') }, { timestamps: false });
    await Workspace.updateOne({ _id: newest._id }, { createdAt: new Date('2026-02-01T00:00:00Z') }, { timestamps: false });

    const oldestScope = await workspaceScope(owner._id, oldest._id);
    assert.deepEqual(oldestScope.value.$in.map(String), [String(oldest._id), 'null']);
    assert.equal(String((await workspaceScope(owner._id, newest._id)).value), String(newest._id));
    assert.equal((await workspaceScope(owner._id, foreignWorkspace._id)).forbidden, true);
    assert.equal((await workspaceScope(owner._id, 'not-an-id')).error, 'Invalid workspace filter');
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
