import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  AssignmentQueue,
  ChatAssignment,
  ChatTransfer,
  Contact,
  Role,
  Team,
  User
} from '../models/index.js';
import { transferConversation } from '../controllers/chat.controller.js';

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});

const callTransfer = async (user, body) => {
  const res = response();
  await transferConversation({ user, body }, res);
  return res;
};

test('conversation transfers are tenant-safe, audited, and queue unavailable teams', async () => {
  const databaseName = `wapi_conversation_transfer_${process.pid}_${Date.now()}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${databaseName}`, { autoIndex: false, autoCreate: false });
  try {
    const agentRole = await Role.create({ name: 'agent' });
    const ownerA = await User.create({ name: 'Owner A', email: 'transfer-owner-a@test.local' });
    const ownerB = await User.create({ name: 'Owner B', email: 'transfer-owner-b@test.local' });
    const teamA = await Team.create({ user_id: ownerA._id, name: 'Support' });
    const teamB = await Team.create({ user_id: ownerA._id, name: 'Billing' });
    const agentA = await User.create({ name: 'Agent A', email: 'transfer-agent-a@test.local', role_id: agentRole._id, created_by: ownerA._id, team_id: teamA._id });
    const agentB = await User.create({ name: 'Agent B', email: 'transfer-agent-b@test.local', role_id: agentRole._id, created_by: ownerA._id, team_id: teamB._id });
    const contact = await Contact.create({ name: 'Customer', phone_number: '97450000001', source: 'whatsapp', user_id: ownerA._id, created_by: ownerA._id });
    const foreignContact = await Contact.create({ name: 'Foreign customer', phone_number: '97450000002', source: 'whatsapp', user_id: ownerB._id, created_by: ownerB._id });

    await ChatAssignment.create({
      sender_number: contact.phone_number,
      receiver_number: 'business',
      agent_id: agentA._id,
      assigned_by: ownerA._id,
      whatsapp_phone_number_id: 'business'
    });

    const agentUser = { id: String(agentA._id), owner_id: ownerA._id, role: 'agent' };
    const direct = await callTransfer(agentUser, {
      contact_id: String(contact._id),
      whatsapp_phone_number_id: 'business',
      destination_type: 'agent',
      agent_id: String(agentB._id),
      note: 'Billing question'
    });
    assert.equal(direct.statusCode, 200);
    assert.equal(direct.body.data.status, 'assigned');

    const assignment = await ChatAssignment.findOne({ sender_number: contact.phone_number, receiver_number: 'business' }).lean();
    assert.equal(String(assignment.agent_id), String(agentB._id));
    const audit = await ChatTransfer.findOne({ contact_id: contact._id }).lean();
    assert.equal(String(audit.from_agent_id), String(agentA._id));
    assert.equal(String(audit.to_agent_id), String(agentB._id));
    assert.equal(audit.note, 'Billing question');

    const unauthorizedAgent = await callTransfer(agentUser, {
      contact_id: String(contact._id),
      whatsapp_phone_number_id: 'business',
      destination_type: 'team',
      team_id: String(teamA._id)
    });
    assert.equal(unauthorizedAgent.statusCode, 403);

    const foreign = await callTransfer({ id: String(ownerA._id), owner_id: ownerA._id, role: 'user' }, {
      contact_id: String(foreignContact._id),
      whatsapp_phone_number_id: 'business',
      destination_type: 'agent',
      agent_id: String(agentA._id)
    });
    assert.equal(foreign.statusCode, 404);

    const queued = await callTransfer({ id: String(ownerA._id), owner_id: ownerA._id, role: 'user' }, {
      contact_id: String(contact._id),
      whatsapp_phone_number_id: 'business',
      destination_type: 'team',
      team_id: String(teamA._id)
    });
    assert.equal(queued.statusCode, 202);
    assert.equal(queued.body.data.status, 'queued');
    assert.ok(await AssignmentQueue.exists({ user_id: ownerA._id, contact_id: contact._id, team_id: teamA._id }));
    const unassigned = await ChatAssignment.findOne({ sender_number: contact.phone_number, receiver_number: 'business' }).lean();
    assert.equal(unassigned.status, 'unassigned');
    assert.equal(unassigned.agent_id, null);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
