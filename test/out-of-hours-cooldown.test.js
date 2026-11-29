import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Contact from '../models/contact.model.js';
import { claimOutOfHoursReply, OUT_OF_HOURS_REPLY_COOLDOWN_MS } from '../utils/automated-response.service.js';

test('out-of-hours reply claim is atomic and becomes available after cooldown', async () => {
  const databaseName = `wapi_out_of_hours_cooldown_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const ownerId = new mongoose.Types.ObjectId();
    const contact = await Contact.create({
      name: 'Cooldown test customer',
      phone_number: '+97455500099',
      user_id: ownerId,
      created_by: ownerId
    });
    const now = new Date('2026-11-28T12:00:00Z');

    const simultaneous = await Promise.all([
      claimOutOfHoursReply(contact._id, now),
      claimOutOfHoursReply(contact._id, now),
      claimOutOfHoursReply(contact._id, now)
    ]);
    assert.equal(simultaneous.filter(Boolean).length, 1);
    assert.equal(await claimOutOfHoursReply(contact._id, new Date(now.getTime() + OUT_OF_HOURS_REPLY_COOLDOWN_MS - 1)), false);
    assert.equal(await claimOutOfHoursReply(contact._id, new Date(now.getTime() + OUT_OF_HOURS_REPLY_COOLDOWN_MS)), true);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
