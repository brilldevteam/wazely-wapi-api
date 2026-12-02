# Changelog

## Live customer privacy - 2026-12-02

- Deliver live conversation events separately to each connected user so agents using Hide Phone Number receive safe customer aliases while owners and unmasked agents retain full details.
- Apply Hide Phone Number changes to active agent sessions immediately and notify the open CRM tab to clear and reload cached customer data without requiring logout.
- Route campaign conversation updates through the same protected delivery layer so live customer identity rules apply consistently.

## Shared inbox customer privacy fixes - 2026-12-02

- Fix message history masking so grouped messages, nested metadata and shared contact cards cannot reveal protected customer names or numbers while business identifiers remain available.
- Hide customer email and address details from protected agents and stop protected contact searches from matching those private fields.
- Add internal contact IDs to primary WhatsApp and QR live-message payloads so masked conversations continue updating without relying on customer numbers.

## Shared inbox customer privacy - 2026-12-02

- Hide customer names, phone numbers and customer-side message identifiers in shared inbox chats, message history, contact profiles, message logs and Contact Directory responses for agents using Hide Phone Number.
- Replace hidden customer identities with stable non-identifying aliases so agents can distinguish conversations without learning customer details.
- Stop protected agents from searching by customer phone number and block contact exports that could reveal hidden identity data.
- Apply the current Hide Phone Number setting on every protected request so privacy changes do not require a new login.

## Supervisor Live View privacy fix - 2026-12-01

- Hide customer names and phone numbers in Supervisor Live View when a permitted agent has Hide Phone Number enabled, matching the shared inbox privacy setting.
- Stop permitted agents with hidden phone numbers from finding conversations by customer number while preserving name search and full owner access.

## Supervisor Live View team permission - 2026-12-01

- Add a dedicated View Supervisor Live permission that workspace owners can assign through Team Configuration.
- Allow supervisor agents with the new permission to monitor live workspace conversations while keeping all other reports and exports restricted.

## UAT fixes 5b - 2026-11-30

- Fix exported phone numbers so CSV and Excel preserve them as plain text without visible apostrophes while retaining formula-injection protection for other fields.
- Stop conversation resolution and reopening from changing assignments outside the current workspace by requiring an owned WhatsApp number and limiting updates to the owner's team.

## UAT fixes - 2026-11-30

- Fix conversation reports so resolved conversations are not counted as currently unassigned.
- Keep the handling agent visible on resolved inbox conversations while preserving read-only ownership rules.
- Fix conversation resolution so matching assignments are consistently marked solved even when stored business-number details differ.
- Improve CSV and Excel exports with readable filter names, display labels, preserved phone numbers and business-timezone dates.
- Change agent-created contacts to belong to the workspace owner so owners can manage them normally.

## QA fixes 4 - 2026-11-29

- Stop malformed supervisor searches from causing server errors by rejecting non-text search filters.
- Fix reopened conversations so only the latest agent assignment becomes active and older assignments remain closed.
- Stop users from pinning or snoozing contacts belonging to another workspace while preserving normal access to their own contacts.
- Improve automated test cleanup so temporary databases are not recreated after each test completes.

## QA fixes 3 - 2026-11-29

- Fix AI reply suggestions for owners and agents so they consistently use the workspace owner's configured model without exposing technical errors or API keys.
- Fix legacy contact reporting so records without a workspace belong only to the owner's oldest workspace.
- Stop agents from reopening a conversation after its latest assignment has moved to another agent.
- Improve automated QA coverage for supervisor access, workspace isolation, AI configuration and conversation ownership while ensuring temporary test databases leave no indexes behind.

## QA fixes 2 - 2026-11-29

- Stop agents from assigning chatbots, tags or notes to conversations owned by coworkers.
- Restore an agent's ability to delete and reopen their own conversations without weakening coworker protections.
- Stop owners from assigning conversations to disabled agents.
- Keep legacy contacts in only the owner's oldest workspace report so workspace totals are not duplicated.
- Tighten supervisor history validation and fix agent AI reply suggestions to use the workspace owner's configuration.
- Fix chat clearing when older messages do not record a WhatsApp provider.

## QA fixes - 2026-11-29

- Fix shared-inbox assignment details so agents can identify and work on conversations assigned to them.
- Stop agents from opening supervisor reports or exporting customer phone numbers and coworker performance data.
- Stop agents from clearing, deleting, pinning, snoozing, resolving or reassigning conversations owned by coworkers.
- Fix supervisor searches containing punctuation and limit live monitoring to recent activity to prevent avoidable full-history processing.
- Fix reopened conversations so old closure events are not reported as a current resolution time.
- Improve workspace report isolation and attach new manual and outbound contacts to their selected workspace.
- Change agent report filters to use permanent assignment history so closed and transferred conversations remain included.

## Report filters and exports - 2026-11-29

- Add secure CSV and Excel downloads for conversation, response-time and agent-performance reports using the same date, channel, agent, team and workspace filters shown on screen.
- Add formatted Excel summary and detail sheets so supervisors can review, filter and share report results without reformatting raw data.
- Protect spreadsheet downloads from formula injection and limit oversized exports so customer data cannot trigger unsafe cells or unbounded files.
- Keep report downloads behind the existing subscription, analytics and conversation-management access controls with tenant isolation unchanged.

## Supervisor live view - 2026-11-29

- Add a tenant-isolated supervisor view of current conversations, assignees, teams, channels and latest messages.
- Add live operational counts for open, unassigned and unanswered conversations so supervisors can identify work needing attention.
- Add agent, team, channel, status and assignment filters without changing conversation ownership when a supervisor views a chat.
- Restrict the supervisor endpoint to authorized non-agent accounts even when an agent team has ordinary conversation permission.
- Reuse the shared inbox and existing assignment and transfer controls so monitoring does not create a separate conversation state.

## Agent performance reports - 2026-11-29

- Add tenant-isolated agent performance reporting for assigned and closed conversations, response times and conversation transfers.
- Add date, channel, agent, team and workspace filters so supervisors can review the relevant staff and conversations.
- Add permanent assignment history so automatic, manual, queued and transferred assignments remain attributable after a conversation changes hands.
- Add exact agent attribution to newly sent messages so response-time credit follows the person who replied rather than the current assignee.
- Keep older unavailable agent attribution unreported instead of crediting work to the wrong person.

## Response-time reports - 2026-11-28

- Add tenant-isolated first-response, average-response and resolution-time reporting with the existing date, channel, agent, team and workspace filters.
- Add per-conversation response details and keep unanswered conversations visible without including them in response-time averages.
- Add an exact resolution timestamp whenever a conversation is closed and clear it when the conversation is reopened.
- Improve historical accuracy by using existing conversation-resolution events when older closed conversations do not yet have a resolution timestamp.
- Stop invalid conversation status values from being saved and avoid estimating missing resolution times from unrelated contact updates.

## Conversation reports - 2026-11-28

- Add a tenant-isolated conversation reporting endpoint with reusable date, channel, agent, team and workspace filters.
- Add accurate totals for new, open, closed, unanswered and unassigned conversations, plus incoming and outgoing message activity.
- Add conversation breakdowns for WhatsApp, Instagram, Facebook, click-to-chat ads, Telegram and Twitter while excluding reactions and internal system events.
- Limit report ranges to one year and require both analytics access and conversation-management permission.

## Shared conversation visibility - 2026-11-28

- Change the agent inbox to show every conversation in the customer workspace instead of only conversations assigned to the signed-in agent.
- Add the assigned agent, department, waiting state and personal ownership status to conversation responses so staff can see who is responsible for each customer.
- Stop agents from replying to conversations assigned to coworkers while keeping the full message history available for team awareness.
- Stop read-only viewers from clearing unread messages and prevent contacts, WhatsApp connections and agent filters from crossing customer workspaces.

## Agent message translation - 2026-11-28

- Add secure access to message translation for customer service agents who can manage conversations.
- Change agent translations to use the workspace owner's configured AI service without exposing its credentials to agents.
- Fix plan usage checks so agent activity, including translations, counts against the workspace subscription and its limits.
- Improve translation validation and customer-facing errors while keeping technical provider details on the server.
- Stop writing customer message content, AI configuration details and credential-bearing provider URLs to server logs.

## Conversation transfers - 2026-11-28

- Add direct conversation transfers between active agents and department transfers that use the existing availability, shift, capacity and assignment strategy rules.
- Add a department waiting queue fallback so conversations are not assigned to unavailable staff and are handed out when an eligible team member becomes available.
- Add a permanent transfer history recording the previous destination, new destination, initiating user, transfer outcome and optional handover note for future performance reports.
- Stop agents from transferring conversations they do not handle and prevent contacts, agents, departments and WhatsApp connections from being transferred across customer workspaces.

## Out-of-hours replies and working-hours security - 2026-11-28

- Add business timezone support and overnight schedules so automatic closed-hours replies follow the customer account's local working hours instead of the server clock.
- Stop repeated out-of-hours replies by limiting them to one response per customer within a 12-hour closed-hours window across Meta and linked-device WhatsApp connections.
- Improve working-hours validation to reject invalid timezones, malformed times, excessive ranges and overlapping daytime or overnight schedules before they affect customer messaging.
- Fix working-hours ownership so authorized agents use their business owner's schedule instead of creating a separate agent-specific record.
- Stop customers from reading or changing another business's WhatsApp configuration or working hours by validating account ownership on every related request.

## Wazely CRM rollout updates - 2026-11-26

### Agent shifts and automatic chat assignment
- Fix all-day shifts so `00:00–24:00` schedules pass both API validation and database validation and remain unchanged when read back.
- Improve invalid shift responses so customers receive a short, useful message while technical database details remain in server logs.
- Fix agent creation and editing so malformed team identifiers return a clear validation response instead of causing a server error.
- Add reusable agent shifts per business (`/api/agent-shifts`): IANA timezone, working days, up to 6 time ranges per day, overnight ranges and all-day `00:00–24:00`, and an active/inactive status. Overlapping ranges (including overnight and Saturday→Sunday wrap) are rejected; a shift still assigned to agents cannot be deleted. Agents can be given a shift (`shift_id`); an inactive shift pauses automatic assignment for its agents.
- Rebuild automatic assignment as one shared service used by the flow "Assign Available Agent" and "Assign Agent" steps, keyword-bot "assign agent" replies and the WhatsApp Sequential assignment setting. A chat only goes to an agent who is active, online, set to Available, inside their shift (or has no shift) and below the optional open-chat limit; distribution is round-robin or least open chats; an open chat stays with its agent.
- Add a persistent waiting queue: when no agent is eligible the chat waits (oldest first per assignment rule, no expiry) and is handed out when an agent comes online, switches to Available, starts their shift or frees a slot, after settings change, and by a 1-minute safety sweep. Chats leave the queue when assigned by hand, resolved, taken by a chatbot/AI Agent, or their contact is deleted. On start-up the old 6-hour queue expiry index is removed.
- Track who is online from the authenticated socket (30-second grace for refreshes, immediate offline on logout, reset on restart) and add `GET/PUT /auth/availability` for the Available/Away status.
- Fix the WhatsApp "Sequential assignment" setting, which queried non-existent fields and never assigned anyone; it now runs on every incoming message. Add `assignment_strategy` and `max_open_chats_per_agent` settings.
- Scope team assignment to the business owner, active teams and agent-role users; include the business owner in "All agents" rotation only when explicitly enabled.
- Emit `chat:assigned`, `agent:presence` and `chat:queue-updated` socket events so agents get an instant "New chat assigned" alert and lists update live.

### Chats, agents and security
- Scope chat resolve/reopen to the business's phone and chat (it could previously affect the same customer in another business); assigning a resolved chat reopens it.
- Stop returning password hashes and reset tokens in the Agents list; return live online state and shift instead.
- Keep an agent's team and shift unless they are actually changed when editing; reject malformed team and shift IDs with 400.
- Return clear 400/404 JSON errors for invalid or missing shift IDs and invalid shift data.
- End the server session on logout and close that login's sockets.
- Deliver live socket events only to the business they belong to and require an active session on socket connect; send QR connection status updates to their owner.
- Stop agent tasks leaking across customer accounts.
- QR (Baileys) chats: fix the empty WA Chat list, scope it to the account, and allow opening, replying to and assigning chats for contacts known only by their WhatsApp LID; always send location name/address.

### Other
- Update currency exchange rates automatically every day (live rates with the admin rate as fallback), fix conversion for QAR and other unsupported currencies, and add new currencies to the end of the list.
- Brand the SMTP test email as "Wazely CRM".
- Hide WhatsApp encryption session dumps from the API logs.

## WAPI v3.3 custom upgrade - 2026-10-03

- Upgrade the API to the WAPI v3.3 vendor release (social media connections and scheduled publishing, Mollie payments, campaign recovery, WhatsApp status sync, campaign batch stats and resume handling).
- Keep all custom behavior; in campaign creation keep the forwarded-host base URL and `/uploads/campaigns` media links alongside the new v3.3 batch stats, and keep resumed campaigns saving `is_paused = false` before restarting with the new resume option.
- Add the new v3.3 runtime dependencies (`@mollie/api-client`, `oauth`).
- Send WhatsApp messages to a contact's phone number when one is known, using the business-scoped user ID (BSUID) or username only for phone-less contacts; Meta rejects template sends addressed to a BSUID with error #131000.

## WAPI v3.2 custom upgrade - 2026-07-16

- Upgrade the API to the complete WAPI v3.2 vendor release while retaining existing custom behavior.
- Add recurring campaign scheduling, custom cron support, campaign batching, Google Forms, announcement support, snooze processing, and expanded integrations.
- Preserve agent/team creation fixes, account credential emails, hard user deletion, campaign failure reporting, media validation, carousel upload mapping, and Meta template rollback.
- Restore the purchased installation state omitted from the vendor archive.
- Add the new v3.2 runtime dependencies and regenerate the dependency lockfile.

## Unreleased

- Make agents inherit their tenant owner's active subscription, plan limits, and shared usage while continuing to use team permissions for access control.
- Fix Location-header campaign delivery for both Meta Business API and Baileys connections, preserving coordinates through queued jobs and rejecting header mismatches before sending.
- Remove the Baileys hard-coded `Hello` retry fallback, cache the real outbound message for encryption retries, and send Location cards plus campaign body text on linked-device connections.
- Refresh selected template header and language metadata from Meta and correctly import, update, and publish Location-header templates.
- Fix template update errors showing a generic "Request failed with status code 400" instead of Meta's actual rejection reason, by using the same robust error-message extraction already used when creating templates.
- Fix marketing templates being misclassified as Coupon Code or Limited Time Offer (and vice versa) so the Coupon Code / Offer Expiration fields only appear for templates that actually use them.
- Fix WhatsApp media campaign delivery by generating publicly reachable upload URLs, validating media against Meta's approved header type, and rolling back local template changes when Meta rejects an update.
- Preserve carousel card-to-file mappings and reject browser-only blob URLs before sending templates to Meta.
- Hard delete staff/member users so deleted emails can be reused immediately.
- Send account credential emails when users or agents are created, while allowing deleted user emails to be reused safely.
- Capture WhatsApp campaign failure details from Meta status webhooks and store them on campaign recipients, campaign error logs, and message metadata.
