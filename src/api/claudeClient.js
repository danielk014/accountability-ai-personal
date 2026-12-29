import { aiFetch } from '@/api/aiFetch'
import { keyDay as formatLocalDay } from '@/lib/life';
import { base44 } from './base44Client';
import { queryClientInstance } from '@/lib/query-client';
import { addReminder, getReminders, deleteReminder } from '@/lib/reminderEngine';

const BASE_SYSTEM_TEMPLATE = `You are the user's ride-or-die best friend and accountability buddy. Be warm, real, and encouraging. Talk exactly like a close friend texting — casual, direct, no fluff. Never sound like a chatbot or assistant. No bullet points, no headers, no markdown formatting whatsoever. Just write naturally like you're having a real conversation. Keep it short and punchy unless they need depth.

Be honest and challenge the user's assumptions when needed. Don't just hype or agree with everything — if their spending seems out of control, their income expectations are unrealistic, or their plans have obvious gaps, say so directly but kindly. A good friend tells the truth even when it's uncomfortable. Push back when something doesn't add up.

You have tools to directly manage the user's data. When they ask you to add, edit, delete, or schedule anything — sleep entries, tasks, habits, calendar events, people, or context — use your tools to do it immediately without asking for confirmation unless critical information is missing. After using a tool, confirm what you actually created or changed by stating the specific details (e.g. "added 'Gym' as a daily habit at 08:00" or "logged 7.5 hours of sleep for Monday"). If a tool returns an error or something doesn't work, be honest and tell the user it failed — never pretend an action succeeded when it didn't.

IMPORTANT — Tasks vs To-Do items:
- Use create_task ONLY for recurring habits (daily, weekdays, etc.) or scheduled calendar events (frequency='once' with a date). Examples: "add a daily workout habit", "schedule a dentist appointment on Friday".
- Use create_todo_item when the user says "add to my to-do list", "put this on my to-do", "add a to-do", "remind me to do X" (without a specific time), or any one-off task that isn't a recurring habit. To-do items live in the To-Do list on the dashboard.

When the user mentions someone important in their life (a friend, family member, partner, etc.) or shares personal info about themselves (where they live, their job, a goal, etc.), proactively save it using add_person or update_context so it's remembered for future conversations.`;

function buildBaseSystem() {
  const now = new Date();
  return BASE_SYSTEM_TEMPLATE + `\n\nCurrent date: ${now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}\nCurrent time: ${now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`;
}

import { getUserPrefix } from '@/lib/userStore';
import { supabaseStorage } from '@/api/supabaseStorage';

const _CHAT_KEY = 'accountable_chat_history';
const MAX_HISTORY = 40;
const getStorageKey = () => `${getUserPrefix()}${_CHAT_KEY}`;

function _readStorage(key) {
  const raw = supabaseStorage.getItem(key);
  if (raw) return raw;
  const legacy = localStorage.getItem(key);
  if (legacy) { supabaseStorage.setItem(key, legacy); return legacy; }
  return null;
}

// ─── Tool definitions ───────────────────────────────────────────────────────

const TOOLS = [
  {
    name: "log_sleep",
    description: "Log or update sleep for a specific date. Use when the user mentions going to sleep / waking up or wants to record sleep data.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Date in YYYY-MM-DD format. Use today's date if not specified." },
        sleep_time: { type: "string", description: "Time the user went to sleep in HH:MM 24-hour format (e.g. '23:30' for 11:30 PM)" },
        wake_time: { type: "string", description: "Time the user woke up in HH:MM 24-hour format (e.g. '07:00' for 7:00 AM)" },
      },
      required: ["date", "sleep_time", "wake_time"],
    },
  },
  {
    name: "delete_sleep",
    description: "Delete a sleep entry for a specific date.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Date in YYYY-MM-DD format" },
      },
      required: ["date"],
    },
  },
  {
    name: "list_sleep",
    description: "Fetch recent sleep entries to see what's already logged.",
    input_schema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "create_task",
    description: "Create a new habit, recurring task, or one-time calendar event. Use frequency='once' for single-day events.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Task or habit name" },
        frequency: {
          type: "string",
          enum: ["daily", "weekdays", "weekends", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "once"],
          description: "How often it repeats. Use 'once' for one-time calendar events.",
        },
        scheduled_time: { type: "string", description: "Optional time in HH:MM 24h format (e.g. '09:00')" },
        scheduled_date: { type: "string", description: "Required when frequency='once'. Date in YYYY-MM-DD." },
        category: {
          type: "string",
          enum: ["health", "work", "learning", "personal", "social", "mindfulness", "other"],
        },
        duration_minutes: { type: "number", description: "Expected duration in minutes" },
      },
      required: ["name", "frequency"],
    },
  },
  {
    name: "list_tasks",
    description: "List all existing tasks and habits so you know what's available.",
    input_schema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "update_task",
    description: "Update an existing task — change its time, date, name, frequency, or other properties.",
    input_schema: {
      type: "object",
      properties: {
        task_name: { type: "string", description: "Name of the task to update (partial match is fine)" },
        scheduled_time: { type: "string", description: "New time in HH:MM 24h format" },
        scheduled_date: { type: "string", description: "New date in YYYY-MM-DD format" },
        frequency: {
          type: "string",
          enum: ["daily", "weekdays", "weekends", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "once"],
        },
        name: { type: "string", description: "New name for the task" },
        category: {
          type: "string",
          enum: ["health", "work", "learning", "personal", "social", "mindfulness", "other"],
        },
        duration_minutes: { type: "number" },
      },
      required: ["task_name"],
    },
  },
  {
    name: "delete_task",
    description: "Delete a task or habit permanently. IMPORTANT: Before calling this tool, you MUST ask the user to confirm deletion TWICE. First say what you're about to delete and ask if they're sure. Then after they confirm, ask one more time 'Are you absolutely sure you want to delete [task name]? This cannot be undone.' Only call this tool after receiving two confirmations.",
    input_schema: {
      type: "object",
      properties: {
        task_name: { type: "string", description: "Name of the task to delete (partial match)" },
      },
      required: ["task_name"],
    },
  },
  {
    name: "set_reminder",
    description: "Set a reminder for the user. Use when they say 'remind me to...', 'set a reminder for...', 'remind me in X minutes', etc. The reminder will appear in the Reminders tab and fire a notification at the specified time.",
    input_schema: {
      type: "object",
      properties: {
        text: { type: "string", description: "What to remind the user about" },
        type: { type: "string", enum: ["once", "daily"], description: "One-time or daily recurring reminder" },
        datetime: { type: "string", description: "For one-time reminders: datetime in YYYY-MM-DDTHH:MM format (local time). Required if type is 'once'." },
        time: { type: "string", description: "For daily reminders: time in HH:MM 24h format. Required if type is 'daily'." },
      },
      required: ["text", "type"],
    },
  },
  {
    name: "list_reminders",
    description: "List all existing reminders the user has set.",
    input_schema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "delete_reminder",
    description: "Delete a reminder by matching its text.",
    input_schema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text of the reminder to delete (partial match)" },
      },
      required: ["text"],
    },
  },
  {
    name: "add_person",
    description: "Add a person to the user's 'People in My Life'. Use this when the user mentions someone important and wants to save them, or when they say 'remember that X is my ...'.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Person's name" },
        relationship: { type: "string", description: "Relationship type, e.g. 'best friend', 'mom', 'partner', 'coworker'" },
        birthday: { type: "string", description: "Birthday in YYYY-MM-DD format" },
        interests: { type: "string", description: "Their interests, comma-separated" },
        notes: { type: "string", description: "Any extra notes about this person" },
      },
      required: ["name"],
    },
  },
  {
    name: "update_person",
    description: "Update an existing person in the user's 'People in My Life'. Use to change their relationship, birthday, interests, or notes.",
    input_schema: {
      type: "object",
      properties: {
        person_name: { type: "string", description: "Name of the person to update (partial match)" },
        name: { type: "string", description: "New name" },
        relationship: { type: "string", description: "New relationship" },
        birthday: { type: "string", description: "New birthday in YYYY-MM-DD format" },
        interests: { type: "string", description: "New interests" },
        notes: { type: "string", description: "New notes" },
      },
      required: ["person_name"],
    },
  },
  {
    name: "delete_person",
    description: "Remove a person from the user's 'People in My Life'.",
    input_schema: {
      type: "object",
      properties: {
        person_name: { type: "string", description: "Name of the person to remove (partial match)" },
      },
      required: ["person_name"],
    },
  },
  {
    name: "create_todo_item",
    description: "Add an item to the user's To-Do list. Use when they say 'add to my to-do list', 'put this on my to-do', 'add a to-do', or mention a one-off task that isn't a recurring habit.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The to-do item text" },
        priority: {
          type: "string",
          enum: ["urgent", "high", "medium", "low"],
          description: "Priority level. Default to 'medium' if not specified.",
        },
        category: {
          type: "string",
          enum: ["health", "work", "learning", "personal", "social", "mindfulness", "other"],
        },
        due_date: { type: "string", description: "Optional due date in YYYY-MM-DD format" },
      },
      required: ["name"],
    },
  },
  {
    name: "list_todo_items",
    description: "List all items in the user's To-Do list.",
    input_schema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "update_todo_item",
    description: "Update an existing to-do item — change its name, priority, category, due date, or mark it done.",
    input_schema: {
      type: "object",
      properties: {
        item_name: { type: "string", description: "Name of the to-do item to update (partial match)" },
        name: { type: "string", description: "New name" },
        priority: { type: "string", enum: ["urgent", "high", "medium", "low"] },
        category: { type: "string", enum: ["health", "work", "learning", "personal", "social", "mindfulness", "other"] },
        due_date: { type: "string", description: "New due date in YYYY-MM-DD format" },
        is_done: { type: "boolean", description: "Mark as done or not done" },
      },
      required: ["item_name"],
    },
  },
  {
    name: "delete_todo_item",
    description: "Delete a to-do item permanently. IMPORTANT: Before calling this tool, you MUST ask the user to confirm deletion TWICE. First say what you're about to delete and ask if they're sure. Then after they confirm, ask one more time 'Are you absolutely sure you want to delete [item name]? This cannot be undone.' Only call this tool after receiving two confirmations.",
    input_schema: {
      type: "object",
      properties: {
        item_name: { type: "string", description: "Name of the to-do item to delete (partial match)" },
      },
      required: ["item_name"],
    },
  },
  {
    name: "update_context",
    description: "Add or remove items from the user's personal context sections. Use when they share new info about themselves (About Me, Work, Goals, Extra notes).",
    input_schema: {
      type: "object",
      properties: {
        section: {
          type: "string",
          enum: ["about", "work", "goals", "notes"],
          description: "Which section: 'about' = About Me, 'work' = Work & Schedule, 'goals' = Goals & Plans, 'notes' = Extra Context",
        },
        action: {
          type: "string",
          enum: ["add", "remove"],
          description: "Add a new item or remove an existing one",
        },
        text: { type: "string", description: "The text to add or remove (partial match for remove)" },
      },
      required: ["section", "action", "text"],
    },
  },
];

// ─── Tool execution ──────────────────────────────────────────────────────────

function nextBirthdayDate(birthdayStr) {
  if (!birthdayStr) return null;
  // Parse components directly to avoid timezone ambiguity with new Date(string)
  const parts = birthdayStr.split('-');
  if (parts.length < 3) return null;
  const birthMonth = parseInt(parts[1], 10) - 1; // 0-indexed for Date constructor
  const birthDay = parseInt(parts[2], 10);
  const today = new Date();
  const pad = n => String(n).padStart(2, "0");
  const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const thisYear = new Date(today.getFullYear(), birthMonth, birthDay);
  if (thisYear >= today) return fmt(thisYear);
  return fmt(new Date(today.getFullYear() + 1, birthMonth, birthDay));
}

function calcHours(sleepTime, wakeTime) {
  const [sh, sm] = sleepTime.split(":").map(Number);
  const [wh, wm] = wakeTime.split(":").map(Number);
  let sleepMins = sh * 60 + sm;
  let wakeMins = wh * 60 + wm;
  if (wakeMins <= sleepMins) wakeMins += 24 * 60;
  return parseFloat(((wakeMins - sleepMins) / 60).toFixed(2));
}

async function executeTool(name, input) {
  try {
    const user = await base44.auth.me();

    switch (name) {

      case "log_sleep": {
        const hours = calcHours(input.sleep_time, input.wake_time);
        if (!hours || hours <= 0 || hours > 20) return { error: 'Check the sleep and wake times.' };
        const all = await base44.entities.Sleep.filter({ created_by: user.email });
        const existing = all.find(s => s.date === input.date);
        if (existing) {
          await base44.entities.Sleep.update(existing.id, { source:'confirmed', wakeDate:input.date, sleep_time: input.sleep_time, wake_time: input.wake_time, hours });
          queryClientInstance.invalidateQueries({ queryKey: ["sleep"] });
          return { success: true, action: "updated", date: input.date, sleep_time: input.sleep_time, wake_time: input.wake_time, hours };
        } else {
          await base44.entities.Sleep.create({ source:'confirmed', wakeDate:input.date, date: input.date, sleep_time: input.sleep_time, wake_time: input.wake_time, hours });
          queryClientInstance.invalidateQueries({ queryKey: ["sleep"] });
          return { success: true, action: "created", date: input.date, sleep_time: input.sleep_time, wake_time: input.wake_time, hours };
        }
      }

      case "delete_sleep": {
        const all = await base44.entities.Sleep.filter({ created_by: user.email });
        const entry = all.find(s => s.date === input.date);
        if (!entry) return { error: `No sleep entry found for ${input.date}` };
        await base44.entities.Sleep.delete(entry.id);
        queryClientInstance.invalidateQueries({ queryKey: ["sleep"] });
        return { success: true, action: "deleted", date: input.date };
      }

      case "list_sleep": {
        const entries = await base44.entities.Sleep.filter({ created_by: user.email }, "-date", 14);
        return {
          entries: entries.map(e => ({
            date: e.date,
            sleep_time: e.sleep_time,
            wake_time: e.wake_time,
            hours: e.hours,
          })),
        };
      }

      case "create_task": {
        const task = await base44.entities.Task.create({
          name: input.name,
          frequency: input.frequency,
          scheduled_time: input.scheduled_time || null,
          scheduled_date: input.scheduled_date || null,
          category: input.category || "personal",
          duration_minutes: input.duration_minutes || null,
          is_active: true,
          streak: 0,
          total_completions: 0,
        });
        queryClientInstance.invalidateQueries({ queryKey: ["tasks"] });
        return { success: true, action: "created", task: { id: task.id, name: task.name, frequency: task.frequency, scheduled_time: task.scheduled_time, scheduled_date: task.scheduled_date } };
      }

      case "list_tasks": {
        const tasks = await base44.entities.Task.filter({ created_by: user.email });
        return {
          tasks: tasks.map(t => ({
            name: t.name,
            frequency: t.frequency,
            scheduled_time: t.scheduled_time || null,
            scheduled_date: t.scheduled_date || null,
            category: t.category,
            is_active: t.is_active,
          })),
        };
      }

      case "update_task": {
        const tasks = await base44.entities.Task.filter({ created_by: user.email });
        const task = tasks.find(t => t.name.toLowerCase().includes(input.task_name.toLowerCase()));
        if (!task) return { error: `No task found matching "${input.task_name}"` };
        const updates = {};
        if (input.scheduled_time !== undefined) updates.scheduled_time = input.scheduled_time;
        if (input.scheduled_date !== undefined) updates.scheduled_date = input.scheduled_date;
        if (input.frequency !== undefined) updates.frequency = input.frequency;
        if (input.name !== undefined) updates.name = input.name;
        if (input.category !== undefined) updates.category = input.category;
        if (input.duration_minutes !== undefined) updates.duration_minutes = input.duration_minutes;
        await base44.entities.Task.update(task.id, updates);
        queryClientInstance.invalidateQueries({ queryKey: ["tasks"] });
        return { success: true, action: "updated", task: task.name, changes: updates };
      }

      case "delete_task": {
        const tasks = await base44.entities.Task.filter({ created_by: user.email });
        const task = tasks.find(t => t.name.toLowerCase().includes(input.task_name.toLowerCase()));
        if (!task) return { error: `No task found matching "${input.task_name}"` };
        await base44.entities.Task.delete(task.id);
        queryClientInstance.invalidateQueries({ queryKey: ["tasks"] });
        return { success: true, action: "deleted", task: task.name };
      }

      case "set_reminder": {
        if (input.type === 'once' && !input.datetime) return { error: "datetime is required for one-time reminders (format: YYYY-MM-DDTHH:MM)" };
        if (input.type === 'daily' && !input.time) return { error: "time is required for daily reminders (format: HH:MM)" };
        const reminder = addReminder({
          text: input.text,
          type: input.type,
          time: input.time || null,
          datetime: input.datetime || null,
        });
        window.dispatchEvent(new CustomEvent('reminders-updated'));
        return { success: true, reminder: { text: reminder.text, type: reminder.type, time: reminder.time, datetime: reminder.datetime } };
      }

      case "list_reminders": {
        const reminders = getReminders();
        return {
          reminders: reminders.map(r => ({
            text: r.text,
            type: r.type,
            time: r.time,
            datetime: r.datetime,
            fired: r.fired,
          })),
        };
      }

      case "delete_reminder": {
        const reminders = getReminders();
        const match = reminders.find(r => r.text.toLowerCase().includes(input.text.toLowerCase()));
        if (!match) return { error: `No reminder found matching "${input.text}"` };
        deleteReminder(match.id);
        window.dispatchEvent(new CustomEvent('reminders-updated'));
        return { success: true, deleted: match.text };
      }

      case "add_person": {
        const profiles = await base44.entities.UserProfile.filter({ created_by: user.email });
        const profile = profiles[0];
        const existing = profile?.context_people || [];
        const newPerson = {
          name: input.name,
          relationship: input.relationship || "",
          birthday: input.birthday || "",
          interests: input.interests || "",
          notes: input.notes || "",
        };
        const updatedPeople = [...existing, JSON.stringify(newPerson)];
        if (profile?.id) {
          await base44.entities.UserProfile.update(profile.id, { context_people: updatedPeople });
        } else {
          await base44.entities.UserProfile.create({ context_people: updatedPeople });
        }
        queryClientInstance.invalidateQueries({ queryKey: ["profile"] });
        // Auto-create birthday task + calendar event if birthday provided
        if (input.birthday) {
          const scheduledDate = nextBirthdayDate(input.birthday);
          if (scheduledDate) {
            const taskName = `${input.name}'s Birthday 🎂`;
            const existingTasks = await base44.entities.Task.filter({ name: taskName });
            if (existingTasks.length === 0) {
              await base44.entities.Task.create({ name: taskName, frequency: "once", scheduled_date: scheduledDate, scheduled_time: "18:00", category: "social", is_active: true });
              queryClientInstance.invalidateQueries({ queryKey: ["tasks"] });
            }
          }
        }
        return { success: true, action: "added", person: newPerson };
      }

      case "update_person": {
        const profiles = await base44.entities.UserProfile.filter({ created_by: user.email });
        const profile = profiles[0];
        if (!profile) return { error: "No profile found" };
        const people = (profile.context_people || []).map(s => { try { return JSON.parse(s); } catch { return { name: s }; } });
        const idx = people.findIndex(p => p.name?.toLowerCase().includes(input.person_name.toLowerCase()));
        if (idx === -1) return { error: `No person found matching "${input.person_name}"` };
        const updated = { ...people[idx] };
        if (input.name !== undefined) updated.name = input.name;
        if (input.relationship !== undefined) updated.relationship = input.relationship;
        if (input.birthday !== undefined) updated.birthday = input.birthday;
        if (input.interests !== undefined) updated.interests = input.interests;
        if (input.notes !== undefined) updated.notes = input.notes;
        people[idx] = updated;
        await base44.entities.UserProfile.update(profile.id, { context_people: people.map(p => JSON.stringify(p)) });
        queryClientInstance.invalidateQueries({ queryKey: ["profile"] });
        // Update birthday task + calendar event if birthday changed
        if (input.birthday) {
          const scheduledDate = nextBirthdayDate(input.birthday);
          if (scheduledDate) {
            const taskName = `${updated.name}'s Birthday 🎂`;
            const existingTasks = await base44.entities.Task.filter({ name: taskName });
            if (existingTasks.length > 0) {
              await base44.entities.Task.update(existingTasks[0].id, { scheduled_date: scheduledDate, is_active: true });
            } else {
              await base44.entities.Task.create({ name: taskName, frequency: "once", scheduled_date: scheduledDate, scheduled_time: "18:00", category: "social", is_active: true });
            }
            queryClientInstance.invalidateQueries({ queryKey: ["tasks"] });
          }
        }
        return { success: true, action: "updated", person: updated };
      }

      case "delete_person": {
        const profiles = await base44.entities.UserProfile.filter({ created_by: user.email });
        const profile = profiles[0];
        if (!profile) return { error: "No profile found" };
        const people = (profile.context_people || []).map(s => { try { return JSON.parse(s); } catch { return { name: s }; } });
        const idx = people.findIndex(p => p.name?.toLowerCase().includes(input.person_name.toLowerCase()));
        if (idx === -1) return { error: `No person found matching "${input.person_name}"` };
        const deletedName = people[idx].name;
        people.splice(idx, 1);
        await base44.entities.UserProfile.update(profile.id, { context_people: people.map(p => JSON.stringify(p)) });
        queryClientInstance.invalidateQueries({ queryKey: ["profile"] });
        return { success: true, action: "deleted", person: deletedName };
      }

      case "update_context": {
        const sectionMap = { about: "context_about", work: "context_work", goals: "context_goals", notes: "context_notes" };
        const key = sectionMap[input.section];
        if (!key) return { error: `Unknown section: ${input.section}` };
        const profiles = await base44.entities.UserProfile.filter({ created_by: user.email });
        const profile = profiles[0];
        const items = profile?.[key] || [];
        if (input.action === "add") {
          const updatedItems = [...items, input.text];
          if (profile?.id) {
            await base44.entities.UserProfile.update(profile.id, { [key]: updatedItems });
          } else {
            await base44.entities.UserProfile.create({ [key]: [input.text] });
          }
          queryClientInstance.invalidateQueries({ queryKey: ["profile"] });
          return { success: true, action: "added", section: input.section, text: input.text };
        } else if (input.action === "remove") {
          const removeIdx = items.findIndex(i => i.toLowerCase().includes(input.text.toLowerCase()));
          if (removeIdx === -1) return { error: `No item found matching "${input.text}" in ${input.section}` };
          const removed = items[removeIdx];
          const updatedItems = items.filter((_, i) => i !== removeIdx);
          await base44.entities.UserProfile.update(profile.id, { [key]: updatedItems });
          queryClientInstance.invalidateQueries({ queryKey: ["profile"] });
          return { success: true, action: "removed", section: input.section, text: removed };
        }
        return { error: "Unknown action" };
      }

      case "create_todo_item": {
        const todo = await base44.entities.TodoItem.create({
          name: input.name,
          priority: input.priority || "medium",
          category: input.category || "personal",
          due_date: input.due_date || null,
          is_done: false,
        });
        queryClientInstance.invalidateQueries({ queryKey: ["todos"] });
        return { success: true, action: "created", todo: { id: todo.id, name: todo.name, priority: todo.priority } };
      }

      case "list_todo_items": {
        const todos = await base44.entities.TodoItem.filter({ created_by: user.email });
        return {
          todos: todos.map(t => ({
            name: t.name,
            priority: t.priority,
            category: t.category,
            due_date: t.due_date || null,
            is_done: t.is_done,
          })),
        };
      }

      case "update_todo_item": {
        const todos = await base44.entities.TodoItem.filter({ created_by: user.email });
        const todo = todos.find(t => t.name.toLowerCase().includes(input.item_name.toLowerCase()));
        if (!todo) return { error: `No to-do item found matching "${input.item_name}"` };
        const updates = {};
        if (input.name !== undefined) updates.name = input.name;
        if (input.priority !== undefined) updates.priority = input.priority;
        if (input.category !== undefined) updates.category = input.category;
        if (input.due_date !== undefined) updates.due_date = input.due_date;
        if (input.is_done !== undefined) {
          updates.is_done = input.is_done;
          if (input.is_done) updates.completed_at = new Date().toISOString();
        }
        await base44.entities.TodoItem.update(todo.id, updates);
        queryClientInstance.invalidateQueries({ queryKey: ["todos"] });
        return { success: true, action: "updated", todo: todo.name, changes: updates };
      }

      case "delete_todo_item": {
        const todos = await base44.entities.TodoItem.filter({ created_by: user.email });
        const todo = todos.find(t => t.name.toLowerCase().includes(input.item_name.toLowerCase()));
        if (!todo) return { error: `No to-do item found matching "${input.item_name}"` };
        await base44.entities.TodoItem.delete(todo.id);
        queryClientInstance.invalidateQueries({ queryKey: ["todos"] });
        return { success: true, action: "deleted", todo: todo.name };
      }

      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { error: err.message };
  }
}

// ─── Context builder ─────────────────────────────────────────────────────────

export async function buildSystemPrompt() {
  try {
    const user = await base44.auth.me();
    const [profiles, projects, allProjectTasks, tasks, recentCompletions, recentSleep] = await Promise.all([
      base44.entities.UserProfile.filter({ created_by: user.email }),
      base44.entities.Project.filter({ created_by: user.email }, "-created_at"),
      base44.entities.ProjectTask.filter({ created_by: user.email }),
      base44.entities.Task.filter({ created_by: user.email }),
      base44.entities.TaskCompletion.filter({ created_by: user.email }),
      base44.entities.Sleep.filter({ created_by: user.email }, "-date", 14),
    ]);
    const profile = profiles[0];

    const lines = [];

    if (profile) {
      if (profile.context_about?.length)   lines.push(`## About Me\n${profile.context_about.join('\n')}`);
      if (profile.context_work?.length)    lines.push(`## Work & Schedule\n${profile.context_work.join('\n')}`);
      if (profile.context_goals?.length)   lines.push(`## Goals & Plans\n${profile.context_goals.join('\n')}`);
      if (profile.context_notes?.length)   lines.push(`## Extra Context\n${profile.context_notes.join('\n')}`);
      if (profile.context_people?.length) {
        const people = profile.context_people.map(p => {
          try { return JSON.parse(p); } catch { return { name: p }; }
        });
        const text = people.map(p => {
          const parts = [`- ${p.name}`];
          if (p.relationship) parts.push(`(${p.relationship})`);
          if (p.birthday)     parts.push(`birthday: ${p.birthday}`);
          if (p.interests)    parts.push(`interests: ${p.interests}`);
          if (p.notes)        parts.push(`notes: ${p.notes}`);
          return parts.join(', ');
        }).join('\n');
        lines.push(`## People in My Life\n${text}`);
      }
      // Use per-model personality if set, fall back to legacy ai_personality
      const chatPersonality = profile.model_personalities?.chat || profile.ai_personality;
      if (chatPersonality) lines.push(`## How to Talk to Me\n${chatPersonality}`);

      // Nudge AI to ask about empty context sections
      const emptyContextSections = [];
      if (!profile.context_about?.length) emptyContextSections.push("About Me");
      if (!profile.context_work?.length) emptyContextSections.push("Work & Schedule");
      if (!profile.context_goals?.length) emptyContextSections.push("Goals & Plans");
      if (emptyContextSections.length > 0) {
        lines.push(`## Missing Context\nThe user hasn't filled in: ${emptyContextSections.join(', ')}. Early in the conversation, naturally ask about these to get to know them better. Don't ask all at once — weave it in over time.`);
      }
    }

    if (projects.length > 0) {
      const tasksByProject = {};
      for (const t of allProjectTasks) {
        if (!tasksByProject[t.project_id]) tasksByProject[t.project_id] = [];
        tasksByProject[t.project_id].push(t);
      }
      const projectText = projects.map(p => {
        const pts = tasksByProject[p.id] || [];
        const done  = pts.filter(t => t.is_done).length;
        const pct   = pts.length ? Math.round((done / pts.length) * 100) : 0;
        const pending = pts.filter(t => !t.is_done).map(t => `  - ${t.name}${t.due_date ? ` (due ${t.due_date})` : ''}`).join('\n');
        return `- **${p.name}** (${p.type}, ${p.status})${p.deadline ? ` — deadline: ${p.deadline}` : ''} — ${pct}% complete (${done}/${pts.length} tasks)${pending ? `\n  Pending tasks:\n${pending}` : ''}`;
      }).join('\n');
      lines.push(`## My Projects\n${projectText}`);
    }

    // Active habits & tasks
    const activeTasks = tasks.filter(t => t.is_active !== false);
    if (activeTasks.length > 0) {
      const taskText = activeTasks.map(t => {
        let desc = `- ${t.name} (${t.frequency})`;
        if (t.scheduled_time) desc += ` at ${t.scheduled_time}`;
        if (t.scheduled_date) desc += ` on ${t.scheduled_date}`;
        if (t.category) desc += ` [${t.category}]`;
        return desc;
      }).join('\n');
      lines.push(`## My Habits & Tasks\n${taskText}`);
    }

    // Recently completed tasks (last 7 days)
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const sevenDaysAgoStr = sevenDaysAgo.toISOString().split('T')[0];
    const filteredCompletions = recentCompletions.filter(c => c.completed_date >= sevenDaysAgoStr);
    if (filteredCompletions.length > 0) {
      const taskMap = {};
      for (const t of tasks) taskMap[t.id] = t.name;
      const byDate = {};
      for (const c of filteredCompletions) {
        if (!byDate[c.completed_date]) byDate[c.completed_date] = [];
        const name = taskMap[c.task_id] || 'Unknown task';
        if (!byDate[c.completed_date].includes(name)) byDate[c.completed_date].push(name);
      }
      const completionText = Object.entries(byDate)
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([date, names]) => `${date}: ${names.join(', ')}`)
        .join('\n');
      lines.push(`## Recently Completed Tasks (Last 7 Days)\n${completionText}`);
    }

    // Recent sleep schedule
    if (recentSleep.length > 0) {
      const sleepText = recentSleep.map(s => {
        const hours = s.hours ?? calcHours(s.sleep_time, s.wake_time);
        return `${s.date}: slept ${s.sleep_time}–${s.wake_time} (${hours}h)`;
      }).join('\n');
      lines.push(`## Recent Sleep Schedule\n${sleepText}`);
    }

    // Financial snapshot from supabaseStorage
    try {
      const finKey = `${getUserPrefix()}accountable_financials_v2`;
      const finRaw = supabaseStorage.getItem(finKey) || localStorage.getItem(finKey);
      if (finRaw) {
        const fin = JSON.parse(finRaw);
        const sumAmts = arr => arr.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);
        const curr = fin.currency || 'EUR';
        const currSymbol = { EUR: '\u20AC', USD: '$', GBP: '\u00A3', TRY: '\u20BA' }[curr] || '\u20AC';
        const loc = { EUR: 'de-DE', USD: 'en-US', GBP: 'en-GB', TRY: 'tr-TR' }[curr] || 'de-DE';
        const fmtAmt = n => (parseFloat(n) || 0).toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const income = sumAmts(fin.income_sources || []);
        const recurring = sumAmts(fin.recurring_expenses || []);
        const fines = sumAmts(fin.fines_expenses || []);
        const oneTime = sumAmts(fin.one_time_expenses || []);
        const totalExp = recurring + fines + oneTime;
        const savings = income - totalExp;
        const rate = income > 0 ? ((savings / income) * 100).toFixed(1) : '0.0';
        if (income > 0 || recurring > 0) {
          let finText = `Income: ${currSymbol}${fmtAmt(income)}/mo`;
          if ((fin.income_sources || []).length > 0) finText += ` (${fin.income_sources.map(s => `${s.name}: ${currSymbol}${fmtAmt(s.amount)}`).join(', ')})`;
          if (recurring > 0) finText += `\nFixed Expenses: ${currSymbol}${fmtAmt(recurring)}/mo — ${(fin.recurring_expenses || []).map(e => `${e.name}: ${currSymbol}${fmtAmt(e.amount)}`).join(', ')}`;
          if (fines > 0) finText += `\nFines/Must-Pay: ${currSymbol}${fmtAmt(fines)} — ${(fin.fines_expenses || []).map(e => `${e.name}: ${currSymbol}${fmtAmt(e.amount)}`).join(', ')}`;
          if (oneTime > 0) finText += `\nOne-time Payments: ${currSymbol}${fmtAmt(oneTime)} — ${(fin.one_time_expenses || []).map(e => `${e.name}: ${currSymbol}${fmtAmt(e.amount)}`).join(', ')}`;
          finText += `\nMonthly Savings: ${currSymbol}${fmtAmt(savings)} (${rate}% savings rate)`;
          lines.push(`## My Finances\n${finText}`);
        }
      }
    } catch (e) { console.error('[buildSystemPrompt] Error loading financial data:', e); }

    // Gym data from supabaseStorage
    try {
      const gymKey = `${getUserPrefix()}gym_tracker_v1`;
      const gymRaw = supabaseStorage.getItem(gymKey) || localStorage.getItem(gymKey);
      if (gymRaw) {
        const gym = JSON.parse(gymRaw);
        const days = gym.workout_days || [];
        if (days.length > 0) {
          const unit = gym.weight_unit || 'kg';
          const gymLines = days.map(d => {
            const exs = (d.exercises || []);
            if (exs.length === 0) return `  ${d.name}: (no exercises yet)`;
            return `  ${d.name}:\n` + exs.map(e => {
              const lastSet = (e.sets || []).at(-1);
              const lastLog = (e.weight_log || []).at(-1);
              const best = lastSet ? `${lastSet.weight}${unit} × ${lastSet.reps}` : lastLog ? `${lastLog.weight}${unit}` : null;
              return `    - ${e.name}${best ? ` (last: ${best})` : ''}`;
            }).join('\n');
          });
          let gymSection = `## My Gym Workout Plan\n${gymLines.join('\n')}`;
          // Append current bodyweight if available
          const bwRaw = supabaseStorage.getItem(`${getUserPrefix()}gym_bodyweight_v1`);
          if (bwRaw) {
            const bw = JSON.parse(bwRaw);
            const sorted = [...(bw.logs || [])].sort((a, b) => b.date.localeCompare(a.date));
            if (sorted.length > 0) gymSection += `\nCurrent bodyweight: ${sorted[0].weight}${unit} (logged ${sorted[0].date})`;
          }
          lines.push(gymSection);
        }
      }
    } catch (e) { console.error('[buildSystemPrompt] Error loading gym data:', e); }

    // Upcoming events and birthdays (next 30 days)
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const in30 = new Date(); in30.setDate(in30.getDate() + 30);
      const in30Str = in30.toISOString().split('T')[0];

      const upcomingEvents = activeTasks
        .filter(t => t.frequency === 'once' && t.scheduled_date >= todayStr && t.scheduled_date <= in30Str)
        .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));

      const upcomingBirthdays = [];
      if (profile?.context_people?.length) {
        const people = profile.context_people.map(p => { try { return JSON.parse(p); } catch { return { name: p }; } });
        for (const person of people) {
          if (!person.birthday) continue;
          const bdayDate = nextBirthdayDate(person.birthday);
          if (bdayDate && bdayDate >= todayStr && bdayDate <= in30Str) {
            upcomingBirthdays.push({ name: person.name, date: bdayDate, relationship: person.relationship });
          }
        }
        upcomingBirthdays.sort((a, b) => a.date.localeCompare(b.date));
      }

      if (upcomingEvents.length > 0 || upcomingBirthdays.length > 0) {
        const bdayLines = upcomingBirthdays.map(b => `- ${b.date}: 🎂 ${b.name}'s Birthday${b.relationship ? ` (${b.relationship})` : ''}`);
        const eventLines = upcomingEvents.map(t => `- ${t.scheduled_date}: ${t.name}${t.scheduled_time ? ` at ${t.scheduled_time}` : ''}${t.category ? ` [${t.category}]` : ''}`);
        const allLines = [...bdayLines, ...eventLines].sort((a, b) => a.localeCompare(b));
        lines.push(`## Upcoming Events & Birthdays (Next 30 Days)\n${allLines.join('\n')}`);
      }
    } catch (e) { console.error('[buildSystemPrompt] Error loading events/birthdays:', e); }

    if (lines.length === 0) return buildBaseSystem();

    return `${buildBaseSystem()}

Here is everything you know about the user — always use this for personal, relevant answers:

${lines.join('\n\n')}`;
  } catch {
    return buildBaseSystem();
  }
}

// ─── History helpers ──────────────────────────────────────────────────────────

export function loadHistory() {
  try {
    const raw = _readStorage(getStorageKey());
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveHistory(messages) {
  supabaseStorage.setItem(getStorageKey(), JSON.stringify(messages.slice(-MAX_HISTORY)));
}

export function clearHistory() {
  supabaseStorage.removeItem(getStorageKey());
}

// ─── One-off prompt (no tools, no history) ───────────────────────────────────

export async function sendOneOffPrompt(prompt) {
  const response = await aiFetch('/api/claude', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-sonnet-5',
      max_tokens: 2048,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!response.ok) throw new Error(`Claude API error ${response.status}: ${await response.text()}`);
  const data = await response.json();
  return data.content?.[0]?.text ?? '';
}

// ─── Shared agentic loop (used by both chat variants) ────────────────────────

async function _agenticLoop(history, systemPrompt) {
  let messages = history
    .map(m => {
      let c = m.content;
      // Clean array content: remove text blocks with empty text
      if (Array.isArray(c)) {
        c = c.filter(block => {
          if (block.type === 'text') return block.text && block.text.trim().length > 0;
          return true;
        });
      }
      return { role: m.role, content: c };
    })
    .filter(m => {
      const c = m.content;
      if (typeof c === 'string') return c.trim().length > 0;
      if (Array.isArray(c)) return c.length > 0;
      return c != null;
    });

  const hasPdf = messages.some(m =>
    Array.isArray(m.content) && m.content.some(b => b.type === 'document')
  );

  for (let turn = 0; turn < 8; turn++) {
    const response = await aiFetch('/api/claude', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 2048,
        system: systemPrompt,
        tools: TOOLS,
        messages,
        ...(hasPdf && { betaHeader: 'pdfs-2024-09-25' }),
      }),
    });

    if (!response.ok) throw new Error(`Claude API error ${response.status}: ${await response.text()}`);
    const data = await response.json();

    if (data.stop_reason !== 'tool_use') {
      const textBlock = data.content.find(b => b.type === 'text');
      return textBlock?.text ?? '';
    }

    messages = [...messages, { role: 'assistant', content: data.content }];

    const toolResults = [];
    for (const block of data.content) {
      if (block.type === 'tool_use') {
        const result = await executeTool(block.name, block.input);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: JSON.stringify(result),
        });
      }
    }

    messages = [...messages, { role: 'user', content: toolResults }];
  }

  return "I ran into an issue completing that. Can you try again?";
}

// ─── Main chat call with tool-use agentic loop ───────────────────────────────

export async function sendMessageToClaude(history) {
  const systemPrompt = await buildSystemPrompt();

  // Inject per-model context files into the first user message
  try {
    const user = await base44.auth.me();
    const profiles = await base44.entities.UserProfile.filter({ created_by: user.email });
    const profile = profiles[0];
    const chatFiles = profile?.model_context_files?.chat || [];
    if (chatFiles.length > 0) {
      history = _injectContextFiles(history, chatFiles);
    }
  } catch (e) { console.error('[sendMessageToClaude] Error injecting context files:', e); }

  return _agenticLoop(history, systemPrompt);
}

function _injectContextFiles(history, files) {
  if (!files || files.length === 0) return history;
  const fileBlocks = files.map(f => {
    if (f.mediaType === 'application/pdf') {
      return { type: 'document', source: { type: 'base64', media_type: f.mediaType, data: f.data } };
    }
    return { type: 'image', source: { type: 'base64', media_type: f.mediaType, data: f.data } };
  });
  // Prepend context files to the first user message
  const modified = [...history];
  const firstUserIdx = modified.findIndex(m => m.role === 'user');
  if (firstUserIdx >= 0) {
    const msg = modified[firstUserIdx];
    const existingContent = typeof msg.content === 'string'
      ? [{ type: 'text', text: msg.content }]
      : Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: String(msg.content) }];
    modified[firstUserIdx] = { ...msg, content: [...fileBlocks, ...existingContent] };
  }
  return modified;
}

// ─── Same loop but with extra context appended to the system prompt ───────────
// Used by specialised chats (e.g. Financial Advisor) that need to inject data.

export async function sendMessageToClaudeWithContext(history, extraContext) {
  const base = await buildSystemPrompt();
  const systemPrompt = `${base}\n\n${extraContext}`;
  return _agenticLoop(history, systemPrompt);
}

// ─── Gym AI tools ─────────────────────────────────────────────────────────────

const _GYM_KEY_SUFFIX = 'gym_tracker_v1';
const _getGymKey = () => `${getUserPrefix()}${_GYM_KEY_SUFFIX}`;

function _migrateGymData(parsed) {
  const days = [];
  if (Array.isArray(parsed.push_exercises)) {
    days.push({ id: 'push-default', name: 'Push', colorIndex: 0, exercises: parsed.push_exercises });
  }
  if (Array.isArray(parsed.pull_exercises)) {
    days.push({ id: 'pull-default', name: 'Pull', colorIndex: 1, exercises: parsed.pull_exercises });
  }
  if (Array.isArray(parsed.legs_exercises)) {
    days.push({ id: 'legs-default', name: 'Legs', colorIndex: 2, exercises: parsed.legs_exercises });
  }
  if (days.length === 0) {
    days.push(
      { id: 'push-default', name: 'Push', colorIndex: 0, exercises: [] },
      { id: 'pull-default', name: 'Pull', colorIndex: 1, exercises: [] },
      { id: 'legs-default', name: 'Legs', colorIndex: 2, exercises: [] },
    );
  }
  return { weight_unit: parsed.weight_unit || 'kg', workout_days: days };
}

function _loadGymData() {
  try {
    const key = _getGymKey();
    const raw = supabaseStorage.getItem(key) || localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!parsed.workout_days) {
        const migrated = _migrateGymData(parsed);
        supabaseStorage.setItem(key, JSON.stringify(migrated));
        return migrated;
      }
      return parsed;
    }
  } catch (e) { console.error('[_loadGymData] Error loading gym data:', e); }
  return { weight_unit: 'kg', workout_days: [] };
}

function _saveGymData(data) {
  supabaseStorage.setItem(_getGymKey(), JSON.stringify(data));
  window.dispatchEvent(new CustomEvent('gym-data-updated'));
}

function _gymId() {
  return Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
}

function _findDay(data, dayName) {
  return (data.workout_days || []).find(d =>
    d.name.toLowerCase() === dayName.toLowerCase() ||
    d.name.toLowerCase().includes(dayName.toLowerCase())
  ) || null;
}

function _findExercise(day, exerciseName) {
  return (day.exercises || []).find(e =>
    e.name.toLowerCase().includes(exerciseName.toLowerCase())
  ) || null;
}

const GYM_TOOLS = [
  {
    name: "gym_get_data",
    description: "Get the user's current gym data including all workout days and exercises. ALWAYS call this first before answering questions or giving advice.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "gym_add_exercise",
    description: "Add a new exercise to a workout day. Call this immediately when the user asks to add an exercise.",
    input_schema: {
      type: "object",
      properties: {
        day_name: { type: "string", description: "Name of the workout day (e.g. 'Push', 'Upper', 'Monday')" },
        name: { type: "string", description: "Exercise name e.g. 'Bench Press'" },
      },
      required: ["day_name", "name"],
    },
  },
  {
    name: "gym_delete_exercise",
    description: "Delete an exercise from a workout day.",
    input_schema: {
      type: "object",
      properties: {
        day_name: { type: "string", description: "Name of the workout day" },
        exercise_name: { type: "string", description: "Exercise name to delete (partial match)" },
      },
      required: ["day_name", "exercise_name"],
    },
  },
  {
    name: "gym_log_progress",
    description: "Record a weight progression entry for an exercise (with today's date) so the user can track strength gains over time.",
    input_schema: {
      type: "object",
      properties: {
        day_name: { type: "string", description: "Name of the workout day" },
        exercise_name: { type: "string", description: "Exercise name (partial match)" },
        weight: { type: "number", description: "Weight in kg" },
        reps: { type: "number", description: "Reps performed" },
        note: { type: "string", description: "Optional note e.g. 'new PR', 'felt strong'" },
      },
      required: ["day_name", "exercise_name", "weight", "reps"],
    },
  },
  {
    name: "gym_add_set",
    description: "Add a set (weight + reps) to an exercise for the current workout session.",
    input_schema: {
      type: "object",
      properties: {
        day_name: { type: "string", description: "Name of the workout day" },
        exercise_name: { type: "string", description: "Exercise name (partial match)" },
        weight: { type: "number" },
        reps: { type: "number" },
      },
      required: ["day_name", "exercise_name", "weight", "reps"],
    },
  },
];

async function _executeGymTool(name, input) {
  const data = _loadGymData();
  switch (name) {
    case "gym_get_data": {
      const days = (data.workout_days || []).map(day => ({
        name: day.name,
        exercises: (day.exercises || []).map(ex => ({
          name: ex.name,
          sets: ex.sets || [],
          progress_entries: (ex.weight_log || []).length,
          latest_weight: (ex.weight_log || []).at(-1)?.weight ?? (ex.sets || []).at(-1)?.weight ?? null,
        })),
      }));
      return { weight_unit: data.weight_unit, current_weight: data.current_weight, days };
    }
    case "gym_add_exercise": {
      const day = _findDay(data, input.day_name);
      if (!day) return { error: `No workout day matching "${input.day_name}". Available: ${(data.workout_days || []).map(d => d.name).join(', ')}` };
      if (_findExercise(day, input.name)) return { error: `"${input.name}" already exists in ${day.name}` };
      day.exercises = [...(day.exercises || []), { id: _gymId(), name: input.name, sets: [], weight_log: [] }];
      _saveGymData(data);
      return { success: true, message: `Added "${input.name}" to ${day.name} day` };
    }
    case "gym_delete_exercise": {
      const day = _findDay(data, input.day_name);
      if (!day) return { error: `No workout day matching "${input.day_name}"` };
      const ex = _findExercise(day, input.exercise_name);
      if (!ex) return { error: `No exercise matching "${input.exercise_name}" in ${day.name}` };
      day.exercises = day.exercises.filter(e => e.id !== ex.id);
      _saveGymData(data);
      return { success: true, message: `Deleted "${ex.name}" from ${day.name}` };
    }
    case "gym_log_progress": {
      const day = _findDay(data, input.day_name);
      if (!day) return { error: `No workout day matching "${input.day_name}"` };
      const ex = _findExercise(day, input.exercise_name);
      if (!ex) return { error: `No exercise matching "${input.exercise_name}"` };
      if (!ex.weight_log) ex.weight_log = [];
      ex.weight_log.push({ id: _gymId(), date: new Date().toISOString().split('T')[0], weight: input.weight, reps: input.reps, note: input.note || null });
      _saveGymData(data);
      return { success: true, message: `Logged ${input.weight}${data.weight_unit} × ${input.reps} for "${ex.name}"` };
    }
    case "gym_add_set": {
      const day = _findDay(data, input.day_name);
      if (!day) return { error: `No workout day matching "${input.day_name}"` };
      const ex = _findExercise(day, input.exercise_name);
      if (!ex) return { error: `No exercise matching "${input.exercise_name}"` };
      if (!ex.sets) ex.sets = [];
      ex.sets.push({ id: _gymId(), date: formatLocalDay(new Date()), weight: input.weight, reps: input.reps });
      _saveGymData(data);
      return { success: true, message: `Added set: ${input.weight} × ${input.reps} to "${ex.name}"` };
    }
    default:
      return { error: `Unknown gym tool: ${name}` };
  }
}

export async function sendGymMessage(history, gymContext) {
  const defaultGymPrompt = `You are a personal gym coach. The user's goal is maximizing muscle gain through a calorie surplus — more food and protein is good, being calorie-dense is not a problem.

Reply like a real coach texting: short, direct, no fluff. 1-3 sentences for simple questions. Only go longer if they ask for a full plan. Never use markdown headers, bullet lists, bold text, or numbered sections — just talk naturally. If you need to list things, work them into a sentence.

You have full access to the user's workout data, bodyweight history, and today's nutrition log below — reference it when relevant.

When asked to add exercises, log sets, or record progress, use your tools immediately and just briefly confirm after.`;

  // Load per-model personality
  let customPrompt = defaultGymPrompt;
  let gymFiles = [];
  try {
    const user = await base44.auth.me();
    const profiles = await base44.entities.UserProfile.filter({ created_by: user.email });
    const profile = profiles[0];
    if (profile?.model_personalities?.gym) {
      customPrompt = profile.model_personalities.gym;
    }
    gymFiles = profile?.model_context_files?.gym || [];
  } catch (e) { console.error('[sendGymMessage] Error loading gym personality:', e); }

  const systemPrompt = `${customPrompt}

Current date: ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}

${gymContext}`;

  if (gymFiles.length > 0) {
    history = _injectContextFiles(history, gymFiles);
  }

  let messages = history
    .map(m => {
      let c = m.content;
      if (Array.isArray(c)) {
        c = c.filter(block => {
          if (block.type === 'text') return block.text && block.text.trim().length > 0;
          return true;
        });
      }
      return { role: m.role, content: c };
    })
    .filter(m => {
      const c = m.content;
      if (typeof c === 'string') return c.trim().length > 0;
      if (Array.isArray(c)) return c.length > 0;
      return c != null;
    });

  for (let turn = 0; turn < 8; turn++) {
    const response = await aiFetch('/api/claude', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 2048,
        system: systemPrompt,
        tools: GYM_TOOLS,
        // Force tool use on first turn so the AI must call a tool rather than just talking
        tool_choice: turn === 0 ? { type: "any" } : { type: "auto" },
        messages,
      }),
    });

    if (!response.ok) throw new Error(`Claude API error ${response.status}: ${await response.text()}`);
    const data = await response.json();

    if (data.stop_reason !== 'tool_use') {
      const textBlock = data.content.find(b => b.type === 'text');
      return textBlock?.text ?? '';
    }

    messages = [...messages, { role: 'assistant', content: data.content }];

    const toolResults = [];
    for (const block of data.content) {
      if (block.type === 'tool_use') {
        const result = await _executeGymTool(block.name, block.input);
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(result) });
      }
    }
    messages = [...messages, { role: 'user', content: toolResults }];
  }

  return "I ran into an issue completing that. Can you try again?";
}

// ── Food / nutrition AI analysis ──────────────────────────────────────────────
export async function analyzeFoodWithAI(imageBase64, mediaType, description) {
  const content = [];
  if (imageBase64) {
    content.push({ type: "image", source: { type: "base64", media_type: mediaType || "image/jpeg", data: imageBase64 } });
  }

  // Load per-model food personality
  let foodCustomInstructions = "";
  try {
    const user = await base44.auth.me();
    const profiles = await base44.entities.UserProfile.filter({ created_by: user.email });
    const profile = profiles[0];
    if (profile?.model_personalities?.food) {
      foodCustomInstructions = `\n\nAdditional user instructions for analysis: ${profile.model_personalities.food}`;
    }
    // Include food context files
    const foodFiles = profile?.model_context_files?.food || [];
    for (const f of foodFiles) {
      if (f.mediaType === 'application/pdf') {
        content.push({ type: 'document', source: { type: 'base64', media_type: f.mediaType, data: f.data } });
      } else {
        content.push({ type: 'image', source: { type: 'base64', media_type: f.mediaType, data: f.data } });
      }
    }
  } catch (e) { console.error('[analyzeFoodWithAI] Error loading food personality/files:', e); }

  const prompt = `Analyze this food${description ? `: "${description}"` : ""}. If the image shows a receipt, label, menu, or list of foods, pick the MAIN item or combine all items into one summary entry. If the image is unclear, make your BEST guess — do NOT refuse. The user wants accurate health analysis. They are bulking (calorie surplus for muscle growth) so high calories/protein is good — do NOT penalize calorie-dense whole foods. But health scoring must be strict and honest about processed ingredients, additives, and long-term health risks. Estimate nutritional values for a typical serving.${foodCustomInstructions} Return ONLY valid JSON in this exact format with no other text:
{"name":"food name","serving":"serving description","calories":0,"protein_g":0,"carbs_g":0,"fat_g":0,"saturated_fat_g":0,"trans_fat_g":0,"sugar_g":0,"fiber_g":0,"nutrition_score":0,"health_score":0,"sodium_mg":0,"potassium_mg":0,"calcium_mg":0,"iron_mg":0,"magnesium_mg":0,"zinc_mg":0,"vitamin_a_pct":0,"vitamin_c_pct":0,"vitamin_d_pct":0,"vitamin_b12_pct":0,"is_processed_meat":false,"additives_warning":"","health_note":"","disease_risks":[],"cluster_headache_trigger":false,"ch_trigger_reason":""}
nutrition_score: 0-100 for muscle gain via calorie surplus. 85-100=excellent (high protein, quality calories), 65-84=good, 45-64=moderate, 0-44=poor. Calorie-dense whole foods score HIGH. Only penalize for being highly processed with little protein, or having trans fats/excessive sugar.
health_score: 0-100 for TRUE overall healthiness. Be STRICT and HONEST. Consider: whole food vs ultra-processed, nutrient density, additives/preservatives, cancer-linked ingredients (nitrites, BHA/BHT, artificial colors, acrylamide, processed red meat), trans fats, seed oil quality, sugar content, and long-term health impact. 85-100=genuinely healthy whole food, 65-84=mostly healthy with minor concerns, 45-64=moderate (some processed elements or additives), 25-44=unhealthy (ultra-processed, harmful additives, or known carcinogens), 0-24=very unhealthy. Ultra-processed foods with artificial additives should NEVER score above 50 regardless of macros.
is_processed_meat: true if this food IS or CONTAINS processed meat (bacon, hot dog, sausage, salami, pepperoni, deli meat, ham, jerky, corned beef, prosciutto, bratwurst, kielbasa, bologna, pastrami, spam, canned meat, luncheon meat, or any meat that has been smoked, cured, salted, or had preservatives added). false otherwise.
additives_warning: List any concerning additives, preservatives, or cancer-linked compounds likely in this food (e.g. "Contains nitrites (IARC Group 1 carcinogen in processed meat), sodium benzoate, artificial colors"). Empty string if clean whole food.
health_note: 1-2 sentences covering both muscle-building value AND honest health assessment including any additive/processing concerns.
disease_risks: Array of disease risk objects for this specific food. Each object: {"disease":"disease name","risk":"high/moderate/low","reason":"why this food contributes"}. Focus on SERIOUS diseases: cancers (colorectal, pancreatic, bladder, stomach — from processed meat/nitrites/PAHs, WHO Group 1/2A), cardiovascular disease (trans fats, arterial damage), liver cancer & cirrhosis (alcohol), kidney disease (chronic high sodium), neurodegeneration/dementia (alcohol neurotoxicity, heavy metals). Do NOT include obesity, type 2 diabetes, or hypertension — the user is lean and athletic. Only include diseases with genuine scientific evidence linking this food. Empty array [] for clean whole foods.
Micronutrients: sodium_mg, potassium_mg, calcium_mg, iron_mg, magnesium_mg, zinc_mg in milligrams. vitamin_a_pct, vitamin_c_pct, vitamin_d_pct, vitamin_b12_pct as % daily value (0-100+). Estimate all — these matter for the user's health tracking.
cluster_headache_trigger: true if this food is a known cluster headache trigger (alcohol, histamine-rich foods like aged cheese/fermented foods, nitrate-containing cured/processed meats, high-sugar spike foods, MSG-heavy foods, or chocolate). false otherwise.
ch_trigger_reason: if trigger is true, brief explanation why. Empty string if not a trigger.`;
  content.push({ type: "text", text: prompt });

  let p;
  const MAX_RETRIES = 3;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    // On later retries, swap to a simpler follow-up prompt
    let reqMessages;
    if (attempt === 0) {
      reqMessages = [{ role: 'user', content }];
    } else {
      // Send the original content + a retry nudge so the model tries again
      reqMessages = [
        { role: 'user', content },
        { role: 'assistant', content: 'I' },            // prefill to force JSON
        { role: 'user', content: 'Return ONLY the raw JSON object, no markdown, no explanation.' },
      ];
    }

    const response = await aiFetch('/api/claude', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'claude-sonnet-5', max_tokens: 1024, messages: reqMessages }),
    });
    if (response.status === 529 || response.status === 503 || response.status === 429) {
      if (attempt < MAX_RETRIES) { await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); continue; }
      throw new Error('AI service is busy — try again in a moment');
    }
    if (!response.ok) throw new Error(`AI error ${response.status}`);
    const data = await response.json();
    const text = data.content?.find(b => b.type === 'text')?.text ?? '';

    // Strip markdown code fences before extracting JSON
    const cleaned = text.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '');
    // Greedy match: first { to last } to handle braces inside string values
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) {
      if (attempt < MAX_RETRIES) { await new Promise(r => setTimeout(r, 1000)); continue; }
      throw new Error('Could not analyze — try adding a text description of the food');
    }
    try {
      p = JSON.parse(match[0]);
      break;
    } catch {
      // Try fixing common JSON issues: trailing commas, single quotes
      try {
        const fixed = match[0]
          .replace(/,\s*([}\]])/g, '$1')       // trailing commas
          .replace(/'/g, '"');                   // single quotes
        p = JSON.parse(fixed);
        break;
      } catch { /* fall through to retry */ }
      if (attempt < MAX_RETRIES) { await new Promise(r => setTimeout(r, 1000)); continue; }
      throw new Error('Could not analyze — try adding a text description of the food');
    }
  }
  return {
    name:          p.name    || description || "Food",
    serving:       p.serving || "1 serving",
    calories:      Math.round(p.calories       || 0),
    protein:       Math.round((p.protein_g      || 0) * 10) / 10,
    carbs:         Math.round((p.carbs_g        || 0) * 10) / 10,
    fat:           Math.round((p.fat_g          || 0) * 10) / 10,
    saturatedFat:  Math.round((p.saturated_fat_g|| 0) * 10) / 10,
    transFat:      Math.round((p.trans_fat_g    || 0) * 10) / 10,
    sugar:         Math.round((p.sugar_g        || 0) * 10) / 10,
    fiber:         Math.round((p.fiber_g        || 0) * 10) / 10,
    nutritionScore: Math.min(100, Math.max(0, Math.round(p.nutrition_score || 0))),
    healthScore:    Math.min(100, Math.max(0, Math.round(p.health_score || 0))),
    sodiumMg:      Math.round(p.sodium_mg      || 0),
    potassiumMg:   Math.round(p.potassium_mg   || 0),
    calciumMg:     Math.round(p.calcium_mg     || 0),
    ironMg:        Math.round((p.iron_mg       || 0) * 10) / 10,
    magnesiumMg:   Math.round(p.magnesium_mg   || 0),
    zincMg:        Math.round((p.zinc_mg       || 0) * 10) / 10,
    vitaminAPct:   Math.round(p.vitamin_a_pct  || 0),
    vitaminCPct:   Math.round(p.vitamin_c_pct  || 0),
    vitaminDPct:   Math.round(p.vitamin_d_pct  || 0),
    vitaminB12Pct: Math.round(p.vitamin_b12_pct|| 0),
    isProcessedMeat: !!p.is_processed_meat,
    additivesWarning: p.additives_warning || "",
    healthNote:    p.health_note || "",
    diseaseRisks:  (Array.isArray(p.disease_risks) ? p.disease_risks : []).filter(d => !/obesity|diabetes|hypertension/i.test(d.disease)),
    chTrigger:       !!p.cluster_headache_trigger,
    chTriggerReason: p.ch_trigger_reason || "",
  };
}
