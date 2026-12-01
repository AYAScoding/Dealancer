export function accountError(
  error,
  fallback = "Something went wrong. Please try again.",
) {
  if (!error.response)
    return "Unable to connect. Check your connection and try again.";
  if (error.response.status === 413)
    return "This photo is too large. Choose a JPG or PNG under 2 MB.";
  if (error.response.status === 429)
    return "Too many attempts. Wait a minute before trying again.";
  if (error.response.status >= 500)
    return "The server could not complete your request. Please try again shortly.";
  const data = error.response.data;
  if (data?.detail === "Invalid authentication code.")
    return "That code is incorrect or has expired. Enter the latest six-digit code from your authenticator.";
  const messages =
    typeof data === "object" && data
      ? Object.entries(data)
          .filter(([key]) => !["code", "server_time"].includes(key))
          .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
          .filter((value) => typeof value === "string")
      : [];
  return messages.join(" ") || fallback;
}
