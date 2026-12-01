/** The only disallowed commit identity is one containing "bot" as a token. */
const botToken = /(?:^|[^a-z0-9])bot(?:$|[^a-z0-9])/i;

export function isDisallowedCommitIdentity(identity) {
  return botToken.test(identity);
}
