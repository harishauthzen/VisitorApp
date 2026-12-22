export const EMPTY_SORT = { key: null, direction: null }

export function nextSortState(current, key) {
  if (!current || current.key !== key) {
    return { key, direction: 'asc' }
  }
  if (current.direction === 'asc') {
    return { key, direction: 'desc' }
  }
  return { key: null, direction: null }
}

export function toTimestamp(value) {
  if (value == null || value === '') return null
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isNaN(ms) ? null : ms
  }
  const str = String(value).trim()
  if (!str) return null
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str)
  if (dateOnly) {
    const [, y, m, d] = dateOnly.map(Number)
    return Date.UTC(y, m - 1, d)
  }
  const parsed = Date.parse(str)
  return Number.isNaN(parsed) ? null : parsed
}

function isEmptySortValue(value) {
  return value == null || value === '' || (typeof value === 'number' && Number.isNaN(value))
}

export function compareSortValues(left, right) {
  const leftEmpty = isEmptySortValue(left)
  const rightEmpty = isEmptySortValue(right)
  if (leftEmpty && rightEmpty) return 0
  if (leftEmpty) return 1
  if (rightEmpty) return -1

  if (typeof left === 'number' && typeof right === 'number') {
    return left - right
  }
  if (typeof left === 'boolean' && typeof right === 'boolean') {
    return Number(left) - Number(right)
  }

  return String(left).localeCompare(String(right), undefined, {
    numeric: true,
    sensitivity: 'base',
  })
}

export function sortItems(items, sortState, accessors) {
  if (!Array.isArray(items) || !items.length) return items || []
  if (!sortState?.key || !sortState?.direction) return items
  const getter = accessors?.[sortState.key]
  if (typeof getter !== 'function') return items

  const multiplier = sortState.direction === 'desc' ? -1 : 1
  return items
    .map((item, index) => ({ item, index, value: getter(item) }))
    .sort((left, right) => {
      const leftEmpty = isEmptySortValue(left.value)
      const rightEmpty = isEmptySortValue(right.value)
      if (leftEmpty && rightEmpty) return left.index - right.index
      if (leftEmpty) return 1
      if (rightEmpty) return -1
      const diff = compareSortValues(left.value, right.value) * multiplier
      return diff !== 0 ? diff : left.index - right.index
    })
    .map((entry) => entry.item)
}
