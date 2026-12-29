// In-memory fixture: no account credentials, network requests, or production writes.
const user = { id: 'local-preview-user', email: 'preview@example.test', user_metadata: { name: 'Alex Morgan' } };
const now = new Date();
const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
const date = `${month}-${String(now.getDate()).padStart(2, '0')}`;
const timestamp = now.toISOString();
const params = new URLSearchParams(location.search);
const delay = Math.min(5000, Math.max(0, Number(params.get('delay')) || 80));
const financials = {
  currency: 'EUR',
  income_sources: [{ id: 'salary', name: 'Monthly salary', amount: 3250, day: 25, month, recurring: true }, { id: 'freelance', name: 'Freelance design project', amount: 475.5, day: 12, month }],
  recurring_expenses: [{ id: 'rent', name: 'Apartment rent and service charges', amount: 1050, day: 1, month }, { id: 'gym', name: 'Gym membership', amount: 39.95, day: 5, month }],
  one_time_expenses: [{ id: 'groceries', name: 'Weekly groceries', amount: 67.45, month }],
  fines_expenses: [], wishlist_expenses: [], savings_deposits: [{ id: 'savings', name: 'Emergency fund', amount: 500, month }], savings_withdrawals: [],
};
const kv = Object.entries({
  preview_example_test__accountable_financials_v2: financials,
  'dt:daily_tasks': [{ id: 'walk', text: 'Take a walk outside', frequency: 'daily', status: 'pending', category: 'health', completedDates: [] }],
}).map(([key, value]) => ({ user_id: user.id, key, value, updated_at: timestamp }));
const entities = [
  { id: 'planner-profile', entity_type: 'UserProfile', data: { context_people: [JSON.stringify({name: 'Mia', birthday: '1995' + date.slice(4)})] } },
  { id: 'task-1', entity_type: 'Task', data: { name: 'Read for 20 minutes', frequency: 'daily', is_active: true, category: 'learning', scheduled_time: '18:00' } },
  { id: 'task-2', entity_type: 'Task', data: { name: 'Morning movement', frequency: 'daily', is_active: true, category: 'health', scheduled_time: '08:00' } },
  { id: 'todo-1', entity_type: 'TodoItem', data: { name: 'Plan next week', is_done: false, priority: 'medium', due_date: date } },
].map(row => ({ ...row, user_id: user.id, created_at: timestamp, data: { ...row.data, created_by: user.email } }));
const tables = { user_kv: kv, user_entities: entities, user_data: [] };
class Query {
  constructor(table) { this.table = table; this.filters = []; this.action = 'select'; }
  select() { return this; }
  eq(key, value) { this.filters.push(row => row[key] === value); return this; }
  in(key, values) { this.filters.push(row => values.includes(row[key])); return this; }
  lt() { this.filters.push(() => false); return this; }
  filter() { this.filters.push(() => false); return this; }
  not() { return this; }
  order() { return this; }
  limit() { return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  upsert(row, options) { this.action = 'upsert'; this.row = row; this.options = options; return this; }
  insert(row) { this.action = 'upsert'; this.row = row; return this; }
  update(row) { this.action = 'update'; this.row = row; return this; }
  delete() { this.action = 'delete'; return this; }
  then(resolve, reject) { return this.execute().then(resolve, reject); }
  async execute() {
    await new Promise(resolve => setTimeout(resolve, delay));
    const rows = tables[this.table] ||= [];
    const match = row => this.filters.every(filter => filter(row));
    if (this.action === 'upsert') {
      const index = rows.findIndex(row => this.row.key ? row.key === this.row.key : row.id === this.row.id);
      if (index < 0) rows.push(this.row); else if (!this.options?.ignoreDuplicates) rows[index] = this.row;
    } else if (this.action === 'update') rows.filter(match).forEach(row => Object.assign(row, this.row));
    else if (this.action === 'delete') tables[this.table] = rows.filter(row => !match(row));
    const result = rows.filter(match);
    return { data: this.one ? result[0] || null : structuredClone(result), error: null };
  }
}
export const supabaseMisconfigured = false;
export const supabase = {
  async rpc(name) {
    if (name === 'tracker_status') return { data: { latest: timestamp, scheduled: true, bytes: 16455347 } };
    if (name === 'tracker_bin') return { data: [{ id: 'preview', label: 'Task', kind: 'deleted', title: 'Weekend reading', saved: timestamp }] };
    if (name === 'tracker_export') return { data: { version: 1, taken: timestamp, user_id: user.id, user_entities: tables.user_entities, user_kv: tables.user_kv } };
    return { error: new Error('Unsupported preview action') };
  },
  auth: {
    getSession: async () => ({ data: { session: { user } } }),
    getUser: async () => ({ data: { user } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({ error: null }),
  },
  from: table => new Query(table),
  channel: () => ({ on() { return this; }, subscribe() { return this; } }),
  removeChannel() {},
  functions: { invoke: async () => ({ data: null, error: new Error('AI calls are disabled in the local fixture') }) },
};
