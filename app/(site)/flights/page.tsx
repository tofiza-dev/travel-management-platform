import { redirect } from "next/navigation";

/**
 * /flights itself. While flights are off for the visitor the layout renders the
 * ticketing desk in place of this page; once flights are live, the flight
 * search is where this link belongs.
 */
export default function FlightsPage() {
  redirect("/flights/search");
}
