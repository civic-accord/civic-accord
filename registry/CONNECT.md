# Connect your government

Civic Accord lists a local government's public meetings on Issues when its agenda system is connected. Connecting one takes one entry in `registry/local-feeds.json`. No account, no key, no code. Anyone can do it: a resident, a clerk, a civics class, a League chapter.

## What you need

1. **Which agenda system the government uses.** Open its meeting calendar or agendas page and look at the address:
   - `https://<name>.portal.civicclerk.com/`: **CivicClerk**; `<name>` is the `client`. Many governments show this list inside a page of their own site, so look at where the meeting links lead.
   - `https://<name>.legistar.com/Calendar.aspx`: **Legistar**; `<name>` is the `client`.
   - `https://<name>.granicus.com/ViewPublisher.php?view_id=<N>`: **Granicus**; the host is `<name>.granicus.com` and `viewId` is `<N>`. Civic Accord reads only the agenda feed the system publishes for subscribers.
   - `https://<the government's own site>/AgendaCenter`: **CivicPlus** (also called CivicEngage); the `host` is the site's host, for example `nevadamo.gov`.
   See "Which systems can be read" below for the others.

   **BoardDocs (many school boards) can't be connected yet.** It publishes no feed, and its site asks not to be read by programs (its robots.txt disallows everything). Civic Accord only reads what a system publishes for the public to subscribe to, so a BoardDocs board joins when its district also posts agendas on its own site (often a CivicPlus Agenda Center), or when Diligent, which runs BoardDocs, offers a public feed. If your district uses BoardDocs, the most useful thing you can do is ask the district to post a feed or ask Diligent for one.
2. **Its Census ID.** Only residents of that government can respond to its meetings, so each entry carries the Census GEOID:
   - county: the 5-digit county code (state + county), for example `15009` for Maui County, Hawaiʻi;
   - city or village: the 7-digit place code (state + place), for example `0653000` for Oakland, California;
   - town or township: the 10-digit county-subdivision code.
   Find them at the [Census Bureau's geocoder](https://geocoding.geo.census.gov/geocoder/geographies/address?form): enter any address in that government, choose "Current" benchmark and vintage, and read the GEOID from the Counties, Incorporated Places, or County Subdivisions result.
3. **Its time zone**, as an IANA name such as `America/Chicago`, so tonight's meetings aren't dropped early.

## The entry

Add this to the `feeds` list in `registry/local-feeds.json`, with your government's values:

```json
{
 "id": "ca-san-jose",
 "name": "San Jose City Council",
 "state": "CA",
 "level": "city",
 "placeId": "0668000",
 "system": "legistar",
 "client": "sanjose",
 "calendar": "https://sanjose.legistar.com/Calendar.aspx",
 "note": "Council, committee, and other public meetings. Each meeting page and agenda says how to comment.",
 "tz": "America/Los_Angeles",
 "source": "https://www.sanjoseca.gov/your-government/departments-offices/city-clerk"
}
```

For Granicus, replace `"client"` with `"host": "eagle-id.granicus.com", "viewId": "10"` and set `"system": "granicus"`. For CivicPlus, replace `"client"` with `"host": "nevadamo.gov"` and set `"system": "civicplus"`.

Fields: `id` is the state code, a dash, and a short lowercase name. `level` is `county`, `city`, `town`, `township`, or `school`. Use `countyId` for a county, `placeId` for a city or village, `townId` for a town or township. `source` is a page on the government's own site that points to its agenda system, so a reviewer can confirm the client is really theirs.

For CivicClerk, use `"system": "civicclerk"`, the portal's name as `"client"`, and `"calendar": "https://<name>.portal.civicclerk.com/"`.

## Check it

```
node scripts/check-feeds.js          # fields and IDs
node scripts/check-feeds.js --live   # also asks the agenda system for the next 30 days of meetings
```

Then compare one or two upcoming meetings with a second official source: the government's own calendar, a posted agenda, or its published meeting schedule. The body, date, and time must agree. If they don't, or if no official page points to the portal, leave the government out until they do. A wrong meeting date harms residents more than a missing one.

The first check runs automatically on every change. The live check needs a network connection and shows the first meeting found, so you can confirm it's the right government.

## Send it

Open a pull request on [github.com/civic-accord/civic-accord](https://github.com/civic-accord/civic-accord) with the one entry and a line saying who you are (a resident, a clerk, a group). A reviewer confirms the client against the `source` page and merges. Within a few hours the government's meetings appear on Issues for residents of that state, and residents inside its boundary can respond.

## Which systems can be read

Civic Accord reads a system only if it's public without a key or sign-in and its robots.txt lets programs in. Checked December 31, 2026:

| System | Status | Why |
|---|---|---|
| CivicClerk | Connected | Public list behind each portal; robots.txt allows reading |
| CivicPlus Agenda Center | Connected | robots.txt allows the page and asks for 10 seconds between requests to one site; Civic Accord makes one request every 3 hours |
| Granicus | Connected, agenda feed only | The feed is published for subscribers; the other pages ask not to be crawled |
| Legistar | Reader built; new governments wait | It has refused Civic Accord's requests since early December 2026, and Oakland's City Clerk has been asked what is allowed |
| Municode Meetings | No reader yet | robots.txt allows reading |
| eScribe | No reader yet | The site checked has no robots.txt; confirm for each government |
| PrimeGov | Left out | The site checked disallows all programs in robots.txt |
| BoardDocs | Left out | robots.txt disallows all programs, and there is no feed |

## How the CivicPlus reader treats a list

- A meeting appears once its agenda is posted, so a government with nothing listed may still be meeting. Before adding one, check that its main governing body (council, board, or commission) posts there, not only its committees.
- The date comes from the Agenda Center's own listing. The listing has no start time, so each entry says the time is in the agenda.
- Called-off meetings, closed sessions, quorum notices, and yearly schedules are left out. A title that repeats the listed date is shown without it. A title that gives a different date is shown with a note to check the agenda.
- Compare at least one upcoming entry with the posted agenda itself, and check the site's robots.txt, before adding a government.

## How the CivicClerk reader treats a list

- A start between midnight and 6 a.m. is treated as a slip in the portal: the entry stays, but says to check the meeting page for the time.
- `startDateTime` ends in "Z" but is the government's own local time. It's shown as written, never shifted. (Checked against Maui County's official notice for December 23, 2026 at 9:00 a.m. and its agenda for January 4, 2027 at 2:00 p.m.)
- Midnight means no time was entered, so no time is shown.
- Meetings marked cancelled or postponed, closed sessions, and quorum notices are left out.
- If the meeting's name gives a different date from its calendar entry, the meeting is listed with a note to check its page.
- A portal shows only what the government has put on it. Some list a few boards and not others.
- Calendar entries that aren't meetings are left out: tests, "no meeting" notes, holiday closures, year folders such as "FY2026", and anything set to 11:59 PM.
- A meeting that falls on a federal holiday and has no agenda yet stays on the list with a note to check the meeting page, because portals repeat regular meetings through the year.

## If a government changes its agenda system

Set `"paused": true` on its entry, add `"agendas"` (an https link to its official agendas page) and `"pausedNote"` (why). Civic Accord stops reading the old system and, on Issues, shows a plain line saying automatic updates aren't available with a link to the official agendas. It never says there are no meetings. Un-pause when a reader for the new system exists and shows a real meeting end to end with the right date, time, and official link.

## What residents see

Each meeting is listed by body and date, with its time where the system gives one and a link to the official agenda and meeting page. Residents can pick one government under "More filters", and their own governments come first. Civic Accord adds nothing: no summaries, no rewording. The meeting page and agenda say how to comment. Only residents of that county, city, or town can react or keep a record; everyone can read.
