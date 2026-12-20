// Account usernames and passwords: the rules when making an account, shared by the gateway and the front door.
// Sign-in checks the stored account, never these registration rules (older usernames and passwords may differ).
/** Length counts Unicode code points, not UTF-16 units. */
export const PASSWORD = { min: 8, max: 64 } as const;

/** Account names use ASCII letters, digits and underscores. */
export const USERNAME = { min: 4, max: 20 } as const;
export function validUsername(value: string): boolean {
  return value.length >= USERNAME.min && value.length <= USERNAME.max && /^[A-Za-z0-9_]+$/.test(value);
}
