interface Env {
	calliq_db: D1Database;
}

function json(data: unknown, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json",
		},
	});
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);

		// Simple check that the CallIQ API is running
		if (url.pathname === "/api/health" && request.method === "GET") {
			return json({
				success: true,
				message: "CallIQ API is running",
			});
		}

		// Get calls from the CallIQ database
		if (url.pathname === "/api/calls" && request.method === "GET") {
			try {
				const { results } = await env.calliq_db.prepare(`
SELECT
  calls.*,
  contacts.name AS customer_name,
  contacts.phone AS customer_phone,
  users.name AS consultant_name
FROM calls
LEFT JOIN contacts
  ON calls.contact_id = contacts.id
LEFT JOIN users
  ON calls.consultant_id = users.id
ORDER BY calls.created_at DESC
LIMIT 100`
				).all();

				return json({
					success: true,
					calls: results,
				});
			} catch (error) {
				console.error("Unable to load calls:", error);

				return json(
					{
						success: false,
						error: "Unable to load calls",
					},
					500
				);
			}
		}

// Reschedule a follow-up
if (
url.pathname === "/api/follow-ups/reschedule" &&
request.method === "POST"
) {
try {
const body = await request.json() as {
id: number;
due_at: string;
};

const dueDate = new Date(body.due_at);

if (
!Number.isSafeInteger(body.id) ||
body.id <= 0 ||
Number.isNaN(dueDate.getTime()) ||
dueDate.getTime() <= Date.now()
) {
return json({
success: false,
error: "Invalid ID or future date required"
}, 400);
}

const result = await env.calliq_db.prepare(`
UPDATE follow_ups
SET due_at = ?
WHERE id = ?
AND status = 'pending'
`).bind(dueDate.toISOString(), body.id).run();

if (!result.meta.changes) {
return json({
success: false,
error: "No pending follow-up found"
}, 404);
}

return json({
success: true,
message: "Follow-up rescheduled successfully"
});

} catch (error) {
console.error("Unable to reschedule:", error);

return json({
success: false,
error: "Unable to reschedule follow-up"
}, 500);
}
}
// Complete a follow-up
if (
url.pathname === "/api/follow-ups/complete" &&
request.method === "POST"
) {
try {
const body = await request.json() as { id: number };

if (!Number.isSafeInteger(body.id) || body.id <= 0) {
return json({
success: false,
error: "Invalid follow-up ID"
}, 400);
}

const result = await env.calliq_db.prepare(`
UPDATE follow_ups
SET status = 'completed',
completed_at = CURRENT_TIMESTAMP
WHERE id = ?
AND status = 'pending'
`).bind(body.id).run();

if (!result.meta.changes) {
return json({
success: false,
error: "No pending follow-up found"
}, 404);
}

return json({
success: true,
message: "Follow-up completed successfully"
});

} catch (error) {
console.error("Unable to complete follow-up:", error);

return json({
success: false,
error: "Unable to complete follow-up"
}, 500);
}
}// Retrieve completed follow-up history
if (
url.pathname === "/api/follow-ups/history" &&
request.method === "GET"
) {
try {
const { results } = await env.calliq_db.prepare(`
SELECT
f.id,
f.call_id,
f.notes,
f.due_at,
f.completed_at,
f.status,
ct.name AS customer,
u.name AS consultant
FROM follow_ups f
LEFT JOIN contacts ct
ON f.contact_id = ct.id
LEFT JOIN users u
ON f.assigned_to = u.id
WHERE f.status = 'completed'
ORDER BY f.completed_at DESC
`).all();

return json({
success: true,
history: results
});

} catch (error) {
console.error("Unable to load history:", error);

return json({
success: false,
error: "Unable to load completed follow-ups"
}, 500);
}
}
		// Retrieve follow-ups from the CallIQ database
if (url.pathname === "/api/follow-ups" && request.method === "GET") {
try {
const { results } = await env.calliq_db.prepare(`
SELECT
f.id,
f.call_id,
f.due_at,
f.notes,
f.status,
ct.name AS customer,
u.name AS consultant
FROM follow_ups f
LEFT JOIN contacts ct
ON f.contact_id = ct.id
LEFT JOIN users u
ON f.assigned_to = u.id
WHERE f.organization_id = ?
AND f.status = 'pending'
ORDER BY f.due_at ASC
`).bind(1).all();

return json({
success: true,
followups: results
});

} catch (error) {
console.error("Unable to load follow-ups:", error);

return json({
success: false,
error: "Unable to load follow-ups"
}, 500);
}
}
    // Save a new call to the CallIQ database
    if (url.pathname === "/api/calls" && request.method === "POST") {
      try {
        const body = await request.json() as {
			customerName?: string;
			phone?: string;
			email?: string;
			consultant?: string;
          direction?: string;
          call_reason?: string;
          outcome?: string;
          duration_seconds?: number;
          notes?: string;
          appointment_booked?: boolean;
followup?: boolean;
followupDate?: string;
followupTime?: string;
followupReason?: string;
        };



let followupDueAt: string | null = null;

if (body.followup === true) {
if (!body.followupDate || !body.followupTime) {
return json({
success: false,
error: "Follow-up date and time are required"
}, 400);
}

const dueDate = new Date(
`${body.followupDate}T${body.followupTime}:00+10:00`
);

if (Number.isNaN(dueDate.getTime())) {
return json({
success: false,
error: "Invalid follow-up date or time"
}, 400);
}

followupDueAt = dueDate.toISOString();
}
const customerName = body.customerName?.trim();
const customerPhone = body.phone?.trim();
const customerEmail = body.email?.trim();

let contactId: number | null = null;

if (customerName && customerPhone) {
  const contact = await env.calliq_db.prepare(
    `INSERT INTO contacts
      (organization_id, name, phone, email)
     VALUES (?, ?, ?, ?)`
  )
  .bind(1, customerName, customerPhone, customerEmail || null)
  .run();

  contactId = contact.meta.last_row_id;
}let consultantId: number | null = null;

if (body.consultant) {
  const consultant = await env.calliq_db
    .prepare(
      "SELECT id FROM users WHERE name = ? LIMIT 1"
    )
    .bind(body.consultant.trim() ?? "")
    .first<{ id: number }>();

  consultantId = consultant?.id ?? null;
}

        const callStatement = env.calliq_db.prepare(
`INSERT INTO calls (
organization_id,
contact_id,
consultant_id,
direction,
call_reason,
outcome,
duration_seconds,
notes,
appointment_booked
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
).bind(
1,
contactId,
consultantId,
body.direction ?? "Inbound",
body.call_reason ?? null,
body.outcome ?? "Resolved",
body.duration_seconds ?? 0,
body.notes ?? null,
body.appointment_booked ? 1 : 0
);

const statements = [callStatement];

if (body.followup === true && followupDueAt) {
statements.push(
env.calliq_db.prepare(
`INSERT INTO follow_ups (
organization_id,
call_id,
contact_id,
assigned_to,
due_at,
notes,
status
) VALUES (?, last_insert_rowid(), ?, ?, ?, ?, ?)`
).bind(
1,
contactId,
consultantId,
followupDueAt,
body.followupReason ?? null,
"pending"
)
);
}

const [result] = await env.calliq_db.batch(statements);

        return json({
          success: true,
          message: "Call saved successfully",
          id: result.meta.last_row_id,
        }, 201);

      } catch (error) {
        console.error("Unable to save call:", error);

        return json({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }, 500);
      }
    }		return json(
			{
				success: false,
				error: "Not Found",
			},
			404
		);
	},
} satisfies ExportedHandler<Env>
