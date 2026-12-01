const apiUrl = process.env.TASKMIND_API_URL;
const secret = process.env.REMINDER_CRON_SECRET;
if (!apiUrl || !secret) throw new Error("TASKMIND_API_URL and REMINDER_CRON_SECRET are required.");
const response = await fetch(new URL("/api/internal/reminders/dispatch", apiUrl), {
  method: "POST",
  headers: { "x-reminder-cron-secret": secret },
});
const body = await response.text();
if (!response.ok) throw new Error("Reminder dispatch failed (HTTP " + response.status + "): " + body);
console.log(body);
