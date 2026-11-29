import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { WhatsappWaba, WorkingHours, WabaConfiguration } from '../models/index.js';
import { upsertWorkingHours, getWorkingHoursByWaba, deleteWorkingHours } from '../controllers/working-hours.controller.js';
import { getWabaConfiguration, updateWabaConfiguration } from '../controllers/waba-configuration.controller.js';

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});
const call = async (handler, { user, body = {}, params = {} }) => {
  const res = response();
  await handler({ user, body, params }, res);
  return res;
};

test('working hours and WABA settings enforce tenant ownership', async () => {
  const databaseName = `wapi_working_hours_security_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const ownerA = new mongoose.Types.ObjectId();
    const ownerB = new mongoose.Types.ObjectId();
    const agentA = new mongoose.Types.ObjectId();
    const waba = await WhatsappWaba.create({ user_id: ownerA, name: 'Owner A test WABA' });
    const ownerUser = { id: String(ownerA), owner_id: ownerA };
    const ownerBUser = { id: String(ownerB), owner_id: ownerB };
    const agentUser = { id: String(agentA), owner_id: ownerA, role: 'agent' };

    const created = await call(upsertWorkingHours, {
      user: agentUser,
      body: {
        waba_id: String(waba._id),
        timezone: 'Asia/Qatar',
        is_holiday_mode: false,
        monday: { status: 'opened', hours: [{ from: '20:00', to: '02:00' }] }
      }
    });
    assert.equal(created.statusCode, 200);
    const saved = await WorkingHours.findOne({ waba_id: waba._id }).lean();
    assert.equal(String(saved.user_id), String(ownerA));
    assert.equal(saved.timezone, 'Asia/Qatar');

    const foreignRead = await call(getWorkingHoursByWaba, { user: ownerBUser, params: { waba_id: String(waba._id) } });
    assert.equal(foreignRead.statusCode, 403);
    const foreignWrite = await call(upsertWorkingHours, { user: ownerBUser, body: { waba_id: String(waba._id), is_holiday_mode: true } });
    assert.equal(foreignWrite.statusCode, 403);
    const foreignDelete = await call(deleteWorkingHours, { user: ownerBUser, params: { waba_id: String(waba._id) } });
    assert.equal(foreignDelete.statusCode, 403);

    const ownedConfig = await call(getWabaConfiguration, { user: ownerUser, params: { waba_id: String(waba._id) } });
    assert.equal(ownedConfig.statusCode, 200);
    assert.ok(await WabaConfiguration.exists({ waba_id: waba._id }));

    const foreignConfigRead = await call(getWabaConfiguration, { user: ownerBUser, params: { waba_id: String(waba._id) } });
    assert.equal(foreignConfigRead.statusCode, 403);
    const foreignConfigWrite = await call(updateWabaConfiguration, {
      user: ownerBUser,
      params: { waba_id: String(waba._id) },
      body: { round_robin_assignment: true }
    });
    assert.equal(foreignConfigWrite.statusCode, 403);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
