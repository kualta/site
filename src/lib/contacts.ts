import contactsData from "@/data/contacts.json";
import type { Contact } from "@/types";

const contacts: Contact[] = contactsData;

/** Every account, shortest name first, as the links screen lists them. */
export const links = [...contacts].sort(
  (a, b) => a.platform.length + a.label.length - (b.platform.length + b.label.length),
);

/** The two accounts under the name; the rest are one scroll up. */
export const mainContacts = ["bluesky", "github"].flatMap((platform) =>
  contacts.filter((contact) => contact.platform === platform),
);
