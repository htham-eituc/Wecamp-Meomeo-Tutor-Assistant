import { useId, useRef } from 'react';
import './otp-code-input.css';

export function OtpCodeInput({ value, onChange, disabled = false }: {
  value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const helperId = useId();
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = value.padEnd(6, ' ').slice(0, 6).split('');
  function fill(index: number, text: string) {
    const incoming = text.replace(/\D/g, '').slice(0, 6 - index);
    if (!incoming) return;
    const next = [...digits];
    [...incoming].forEach((digit, offset) => { next[index + offset] = digit; });
    onChange(next.join('').trimEnd());
    inputs.current[Math.min(index + incoming.length, 5)]?.focus();
  }
  return <fieldset className="otp-code" disabled={disabled} aria-describedby={helperId}>
    <legend className="otp-code__label">Authenticator code</legend>
    <div className="otp-code__digits">
      {digits.map((digit, index) => <input key={index} ref={element => { inputs.current[index] = element; }}
        className="pw-input otp-code__digit" aria-label={`Digit ${index + 1} of 6`} aria-describedby={helperId}
        type="text" inputMode="numeric" autoComplete={index === 0 ? 'one-time-code' : 'off'}
        pattern="[0-9]" required value={digit.trim()} disabled={disabled}
        onFocus={event => event.currentTarget.select()}
        onChange={event => {
          if (!event.target.value) { const next = [...digits]; next[index] = ' '; onChange(next.join('').trimEnd()); }
          else fill(index, event.target.value.length === 6 ? event.target.value : event.target.value.slice(-1));
        }}
        onPaste={event => { event.preventDefault(); fill(index, event.clipboardData.getData('text')); }}
        onKeyDown={event => {
          if (event.key === 'Backspace') {
            event.preventDefault();
            const target = digit.trim() ? index : Math.max(0, index - 1);
            const next = [...digits]; next[target] = ' '; onChange(next.join('').trimEnd()); inputs.current[target]?.focus();
          } else {
            const target = event.key === 'ArrowLeft' ? Math.max(0, index - 1)
              : event.key === 'ArrowRight' ? Math.min(5, index + 1)
                : event.key === 'Home' ? 0 : event.key === 'End' ? 5 : null;
            if (target !== null) { event.preventDefault(); inputs.current[target]?.focus(); }
          }
        }} />)}
    </div>
    <p id={helperId} className="otp-code__helper">Enter the current 6-digit code from your authenticator app. You can also paste the full code.</p>
  </fieldset>;
}
