import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import { AIModel, AiPromptLog, User, UserSetting } from '../models/index.js';
import { resolveWorkspaceAiConfiguration, transformMessage } from '../controllers/ai-assistance.controller.js';
import { getUserId } from '../middlewares/plan-permission.js';

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});

test('agents inherit workspace AI configuration without receiving another workspace configuration', async () => {
  const databaseName = `wapi_agent_translation_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });

  try {
    const ownerA = await User.create({ name: 'Owner A', email: 'translation-owner-a@test.local' });
    const ownerB = await User.create({ name: 'Owner B', email: 'translation-owner-b@test.local' });
    const agentA = await User.create({ name: 'Agent A', email: 'translation-agent-a@test.local', created_by: ownerA._id });
    const modelIdA = new mongoose.Types.ObjectId();
    const modelIdB = new mongoose.Types.ObjectId();

    await UserSetting.create({ user_id: ownerA._id, ai_model: modelIdA, api_key: 'owner-a-secret' });
    await UserSetting.create({ user_id: ownerB._id, ai_model: modelIdB, api_key: 'owner-b-secret' });

    const config = await resolveWorkspaceAiConfiguration({
      id: String(agentA._id),
      owner_id: ownerA._id,
      role: 'agent'
    });

    assert.equal(String(config.ownerId), String(ownerA._id));
    assert.equal(String(config.modelId), String(modelIdA));
    assert.equal(config.apiKey, 'owner-a-secret');
    assert.notEqual(config.apiKey, 'owner-b-secret');
    assert.equal(String(getUserId({ _id: agentA._id, owner_id: ownerA._id })), String(ownerA._id));
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('translation rejects unsupported languages before contacting an AI provider', async () => {
  const databaseName = `wapi_agent_translation_validation_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });

  try {
    const owner = await User.create({ name: 'Owner', email: 'translation-validation@test.local' });
    await UserSetting.create({
      user_id: owner._id,
      ai_model: new mongoose.Types.ObjectId(),
      api_key: 'local-test-key'
    });

    const res = response();
    await transformMessage({
      user: { id: String(owner._id), owner_id: owner._id, role: 'user' },
      body: { message: 'Hello', language: 'not-supported', feature: 'translate' }
    }, res);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.message, 'Please select a supported target language');
    assert.equal(JSON.stringify(res.body).includes('local-test-key'), false);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('agent translation uses the owner model and records usage against the owner', async () => {
  const databaseName = `wapi_agent_translation_end_to_end_${process.pid}_${Date.now()}`;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'مرحبا' } }] }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });

  try {
    const owner = await User.create({ name: 'Owner', email: 'translation-e2e-owner@test.local' });
    const agent = await User.create({ name: 'Agent', email: 'translation-e2e-agent@test.local', created_by: owner._id });
    const modelId = new mongoose.Types.ObjectId();
    await AIModel.collection.insertOne({
      _id: modelId,
      name: `translation-test-${Date.now()}`,
      display_name: 'Local translation test',
      provider: 'openai',
      model_id: 'local-test-model',
      api_endpoint: `http://127.0.0.1:${address.port}/translate`,
      request_format: 'openai',
      capabilities: { translate: true },
      status: 'active',
      deleted_at: null
    });
    await UserSetting.create({ user_id: owner._id, ai_model: modelId, api_key: 'owner-only-key' });

    const res = response();
    await transformMessage({
      user: { id: String(agent._id), owner_id: owner._id, role: 'agent' },
      body: { message: 'Hello', language: 'ar', feature: 'translate' }
    }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.data.original, 'Hello');
    assert.equal(res.body.data.transformed, 'مرحبا');
    assert.equal(res.body.data.language, 'ar');
    assert.ok(await AiPromptLog.exists({ user_id: owner._id, feature: 'ai_prompts' }));
    assert.equal(await AiPromptLog.exists({ user_id: agent._id, feature: 'ai_prompts' }), null);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await new Promise((resolve) => server.close(resolve));
  }
});
