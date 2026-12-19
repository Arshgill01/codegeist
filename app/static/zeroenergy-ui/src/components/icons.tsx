const paths = {
  "fit": "M2 6V2H6 M10 2H14V6 M14 10V14H10 M6 14H2V10",
  "zoomIn": "M3 8H13 M8 3V13",
  "zoomOut": "M3 8H13",
  "lock": "M3 7H13V14H3Z M5 7V5a3 3 0 0 1 6 0V7 M8 10V11",
  "verified": "M5 8l2 2 4-4",
  "hazard": "M8 2L15 14H1Z M8 6V9 M8 11.5v.1",
  "rovo": "M2 2H14V11H8L4 14V11H2Z M5 6H7L9 4 M9 6H11",
  "back": "M14 8H2 M7 3L2 8L7 13",
  "close": "M3 3L13 13 M13 3L3 13"
};

export function Icon({ name }: { name: keyof typeof paths | 'more' }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    {name === 'more' ? [3,8,13].map(x => <circle key={x} cx={x} cy="8" r="1.25" stroke="none" fill="currentColor" />) : <path d={paths[name]} />}
    {name === 'verified' && <circle cx="8" cy="8" r="6" />}
  </svg>;
}

export function Mark() {
  return <svg className="mark" aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M1 15H6 M18 15H23 M8 14L16 6" />
    <circle cx="7" cy="15" r="2" fill="var(--ze-panel)" /><circle cx="17" cy="15" r="2" fill="var(--ze-panel)" />
    <path d="M17 2V4" stroke="var(--ze-focus)" />
  </svg>;
}
