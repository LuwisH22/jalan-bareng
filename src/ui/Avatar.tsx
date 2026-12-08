/** First letter of a name in a deep green circle. Decorative: the name is always written nearby or in a label. */
export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const initial = Array.from(name.trim())[0] ?? '?';
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.44) }}
    >
      {initial}
    </span>
  );
}
