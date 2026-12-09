export const isSessionAuthError = (status, message = "") => {
  const responseStatus = Number(status);
  if (responseStatus === 401) return true;
  if (responseStatus !== 403) return false;

  const normalizedMessage = String(message);
  return (
    /\b(token|authentication|auth|session)\b/i.test(normalizedMessage) &&
    /\b(invalid|expired|required|missing|denied)\b/i.test(normalizedMessage)
  );
};
