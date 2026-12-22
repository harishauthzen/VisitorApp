export default function SortableTh({
  label,
  sortKey,
  sortState,
  onSort,
  className = '',
}) {
  const isActive = sortState?.key === sortKey && Boolean(sortState?.direction)
  const direction = isActive ? sortState.direction : null
  const ariaSort = direction === 'asc'
    ? 'ascending'
    : direction === 'desc'
      ? 'descending'
      : 'none'
  const nextTitle = direction === 'asc'
    ? `Sort ${label.toLowerCase()} descending`
    : direction === 'desc'
      ? `Reset ${label.toLowerCase()} to normal order`
      : `Sort ${label.toLowerCase()} ascending`

  return (
    <th className={`sortable-th${className ? ` ${className}` : ''}`} aria-sort={ariaSort}>
      <button
        type="button"
        className={`table-sort-button${direction ? ` is-${direction}` : ''}`}
        onClick={() => onSort(sortKey)}
        title={nextTitle}
      >
        <span>{label}</span>
        <span className="table-sort-arrows" aria-hidden="true">
          <svg viewBox="0 0 12 14" fill="none">
            <path className="sort-arrow-up" d="M6 1.5L9.5 5.5H2.5L6 1.5Z" />
            <path className="sort-arrow-down" d="M6 12.5L2.5 8.5H9.5L6 12.5Z" />
          </svg>
        </span>
      </button>
    </th>
  )
}
