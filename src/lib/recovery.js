export function storageLevel(bytes) {
  const percent = bytes / 5000000
  return [95, 85, 70].find(level => percent >= level) || 0
}

export function validExport(data, userId) {
  return Boolean(userId && data?.version === 1 && data.user_id === userId &&
    ['user_entities', 'user_kv'].every(key => Array.isArray(data[key]) &&
      data[key].every(row => row.user_id === userId)))
}

// Keyset pagination keeps old records visible beyond the REST row limit.
export async function collectRecords(fetchPage) {
  const rows = []
  let after
  for (;;) {
    const { data, error } = await fetchPage(after)
    if (error) throw error
    if (!data.length) return rows
    rows.push(...data)
    if (data.length < 500) return rows
    after = data.at(-1).id
  }
}
