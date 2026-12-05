/** Public site facts used on the legal pages. Set VITE_CONTACT_EMAIL when the contact inbox exists. */
export const SITE = {
  name: "Crewbot",
  repoUrl: "https://github.com/AlgoWanderer/crewbot",
  issuesUrl: "https://github.com/AlgoWanderer/crewbot/issues",
  contactEmail: (import.meta.env.VITE_CONTACT_EMAIL as string | undefined)?.trim() || null,
  /** Update this whenever the Privacy or Terms text changes. */
  policyUpdated: "5 December 2026",
};
