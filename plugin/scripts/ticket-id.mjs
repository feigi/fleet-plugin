// The ticket id, stated once for the node scripts: `<n>`, a GitHub issue number
// without a leading zero, or `L<n>`, a local ticket. `L7` and `7` are never the
// same ticket. ticket-id.sh states the same grammar for the shell scripts. PR
// numbers, and issue numbers GitHub returns, are digits only.

/** The id as a regex source, unanchored and with no group of its own. */
export const TICKET_ID = "L?[1-9][0-9]*";

const WHOLE_ID = new RegExp(`^${TICKET_ID}$`);

/** Whether `word` is a ticket id and nothing else. */
export const isTicketId = (word) => WHOLE_ID.test(word);

/** A parsed id as it is held: a Number for a GitHub issue, the string for a
 * local ticket, so that `===` never equates `L7` and 7. */
export const ticketOf = (id) => (id.startsWith("L") ? id : Number(id));

/** Whether a held id (ticketOf()) or its text names a local ticket. */
export const isLocalTicket = (id) => typeof id === "string" && id.startsWith("L");

const numberOf = (id) => Number(isLocalTicket(id) ? id.slice(1) : id);

/** Sort order of held ids: GitHub issues by number, then local tickets by number. */
export const compareTickets = (a, b) => Number(isLocalTicket(a)) - Number(isLocalTicket(b)) || numberOf(a) - numberOf(b);

/** What a command about a local ticket that needs GitHub says. */
export const LOCAL_UNSUPPORTED = "local tickets are not supported yet";
