import { useId } from "react";

export default function OtpInput({ value, onChange, disabled, error = false }) {
  const id = useId();
  return (
    <label className="field" htmlFor={id}>
      Authentication code
      <input
        id={id}
        className="otp-input"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        autoFocus
        disabled={disabled}
        aria-invalid={error}
        value={value}
        onPaste={(event) => {
          event.preventDefault();
          onChange(
            event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6),
          );
        }}
        onChange={(event) =>
          onChange(event.target.value.replace(/\D/g, "").slice(0, 6))
        }
        placeholder="000000"
      />
    </label>
  );
}
