/**
 * How to reach the team about privacy, deletion or a report.
 *
 * Set NEXT_PUBLIC_CONTACT_EMAIL (a shared team inbox, not someone's personal
 * address, so it survives graduation). Until it is set, the pages point people
 * at the in-app controls instead of printing an address nobody reads.
 */
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() || null;

export function ContactLine() {
  return CONTACT_EMAIL ? (
    <>
      email us at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
    </>
  ) : (
    <>use the Report button on any post or message, or delete your account from your Profile</>
  );
}
