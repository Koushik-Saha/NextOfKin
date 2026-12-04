/** Sign-in that comes back to this invite afterwards (S03 with the return URL). */
export const signInHref = (token: string) =>
  `/login?next=${encodeURIComponent(`/invite/${token}`)}`;
