export interface SearchableUser {
  id?: number | string;
  username?: string | null;
  display_username?: string | null;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}

/** Search the public alias as well as the original account fields. */
export const matchesUserSearch = (user: SearchableUser, search: string): boolean => {
  const term = search.trim().replace(/^[@#]+/, '').trim().toLowerCase();
  if (!term) return true;
  const fields = [
    user.display_username,
    user.username,
    user.email,
    `${user.first_name || ''} ${user.last_name || ''}`,
  ];
  return fields.some(value => (value || '').toLowerCase().includes(term))
    || String(user.id ?? '') === term;
};
