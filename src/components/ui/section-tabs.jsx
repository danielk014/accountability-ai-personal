import { useRef } from 'react';

export default function SectionTabs({ items, value, onChange, label, id }) {
  const refs = useRef([]);
  const select = index => { onChange(items[index]); refs.current[index]?.focus(); refs.current[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }); };
  return <div className="section-tabs" role="tablist" aria-label={label}>
    {items.map((item, index) => <button key={item} ref={node => { refs.current[index] = node; }}
      id={`${id}-tab-${index}`} role="tab" type="button" aria-selected={value === item} aria-controls={`${id}-panel`}
      tabIndex={value === item ? 0 : -1} onClick={() => onChange(item)}
      onKeyDown={event => {
        const next = event.key === 'ArrowRight' ? (index + 1) % items.length : event.key === 'ArrowLeft' ? (index - 1 + items.length) % items.length : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null;
        if (next !== null) { event.preventDefault(); select(next); }
      }}>{item}</button>)}
  </div>;
}
