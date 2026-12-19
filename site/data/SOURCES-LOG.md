# Sources log: scholarships.candidate.json

See the [December 19 review of FS-01 through FS-20](RECHECK-FS01-20.md) for updated rules, deadlines, award amounts and source quotes. FS-17 could not be reopened. Earlier entries below are historical.

Checked on: 2026-12-17. Every page below was loaded on this date. I used Scrapling (plain request, or its browser when the plain request came back empty). The Hagan pages were read with a direct HTTP request because Scrapling's text extraction returned nothing. Quotes are kept under 15 words.

## Kept (17)

| ID | Name | URL read | Deadline on page | Amount on page | Doubts |
|---|---|---|---|---|---|
| FS-01 | Coca-Cola Scholars | https://www.coca-colascholarsfoundation.org/apply/ | Phase 1 runs Aug 3 to Sep 30 "each year"; 2027 app now closed | "$20,000 scholarship" | The page gives the date as a yearly pattern, not "Sep 30, 2026". Refugees and asylees are allowed, but I did not tag them as "other". |
| FS-02 | Jack Kent Cooke College Scholarship | https://www.jkcf.org/our-scholarships/college-scholarship-program/how-to-apply/ | Deadline November 11, 2026 (passed) | "as much as $55,000 per year" | Citizenship not stated on this page, so it is left out. |
| FS-03 | Dell Scholars | https://www.dellscholars.org/students/ (redirected from /scholarship/) | Application deadline Jan 12, 2027 | "$20,000 flexible scholarship" | Texas-only for the 2027 cycle. Also needs an approved college readiness program. |
| FS-04 | HSF Scholar Program | https://www.hsf.net/scholarship/ | Still shows the 2026 cycle (Feb 15, 2026, closed) | "$500 - $5,000" | Deadline set to null because no 2027 date is posted yet. |
| FS-05 | APIA Scholarship | https://apiascholars.org/scholarships/ | Open Nov 15, 2026 to Jan 15, 2027 | "$2,500 one-year awards to $20,000 multi-year awards" | First-gen and poverty-line students are a focus but not required, so first_gen is not set. |
| FS-06 | Elks Most Valuable Student | https://www.elks.org/scholars/scholarships/mvs.cfm | "The 2027 MVS application has closed." No date shown | $4,000 runners-up, $30,000 top 20 (four-year) | Deadline null. Need is a judging factor, not a requirement, so need_based is not set. |
| FS-07 | QuestBridge National College Match | https://www.questbridge.org/apply-to-college/programs/national-college-match | 2026 Match deadline was Thursday, October 1 | "valued at over $360,000" | It is an admission match, not a plain scholarship. The $65k income line describes typical finalists, not a hard cutoff. |
| FS-08 | The Gates Scholarship | https://www.thegatesscholarship.org/scholarship/ | Deadline Sept 15, 2026 | Full cost of attendance not covered by other aid | Its 3.3 GPA minimum is weighted (4.0 scale). That is noted in rules_text. |
| FS-09 | Jackie Robinson Foundation Scholarship | https://jackierobinson.org/apply/ (+ /apply/application-faqs/) | Due 5:00 p.m. EST January 14, 2027 | Not stated | amount = null. The FAQ only says the award is paid over four years, with about 60 awards a year. |
| FS-10 | TheDream.US National Scholarship | https://www.thedream.us/scholarships/national-scholarship/ | Opens Nov 1, 2026; closes Feb 28, 2027 | Up to $36,000 for a bachelor's, plus up to $6,000 in stipends | "First-generation" here means first-generation immigrant, not first in family to go to college, so first_gen is not set. |
| FS-11 | Amazon Future Engineer Scholarship | https://www.amazonfutureengineer.com/scholarships | Application deadline January 5, 2027 | "Up to $40,000" | The page says EAD holders are eligible, so the record includes "other". |
| FS-12 | Daniels Scholarship Program | https://danielsfund.org/our-work/scholarships/ (redirected) | Open September 1 to October 15, 2026; now closed | Up to full cost of attendance; $25,000 or $7,500 per year at non-partner schools | Limited to CO/NM/UT/WY. Also needs an ACT/SAT minimum. |
| FS-13 | Equitable Excellence Scholarship | https://equitable.com/foundation/equitable-excellence-scholarship | Open through Tuesday, December 22, 2026 | "$5,000 renewable" for up to four years, $20,000 total | Public high school seniors only. |
| FS-14 | Burger King Scholars (General Track) | https://scholarshipamerica.org/scholarship/burgerking/ | Application period October 15 to December 15, 2026 | "$1,000 - $60,000" | The page says 2027 info is "tentative and subject to change". Only the first 30,000 applications are reviewed. |
| FS-15 | Taco Bell Live Mas Scholarship | https://tacobellfoundation.org/live-mas-scholarship/ | Deadline January 5, 2027 at 5 PM PST | Not stated (past winners shown at $25,000) | amount = null. The linked eligibility FAQ redirected to an old 2025 employee-track page, so I did not use its age or residency rules. Criteria are left empty. |
| FS-16 | Hagan Scholarship (Spring 2027 round) | https://haganscholarships.org/application/ (+ /timeline/, homepage) | Spring round Jan 15 to March 15, 2027 (fall round closed Dec 1, 2026) | $1,000 first year + up to $7,500 per semester for 8 semesters | The page says "3.50 CGPA" without saying weighted or unweighted. It also requires 240 paid work hours in 2027. |
| FS-17 | SWE Emerging First Year Scholars | https://swe.org/scholarships/ (redirected to /scholarships-overview/) | Opens Feb 8, 2027; deadline March 31, 2027 | Not stated on overview page | amount = null. The page does not say women-only, so no gender rule is encoded. |

## Added in follow-up (same day, 2026-12-17): deadlines still ahead

| ID | Name | URL read | Deadline on page | Amount on page | Doubts |
|---|---|---|---|---|---|
| FS-18 | GE-Reagan Foundation Scholarship | https://www.reaganfoundation.org/education/ge-reagan-foundation-scholarship | January 7, 2027 at 3:00 p.m. EST | $10,000 renewable, "up to $40,000 total" | U.S. citizens only. Need is considered but not required. |
| FS-19 | ACS Catalyst Scholarship | https://www.acs.org/education/acs-undergraduate-scholarship.html | "Catalyst closes Feb 2, 2027" | "$10,000, renewable" | The page says full-time enrollment for "2026–27", which looks stale for seniors. majors = chemistry only, but chemical engineering and biochemistry also qualify (noted in also_check). |
| FS-20 | McDonald's HACER National Scholarship | https://www.mcdonalds.com/us/en-us/community/hacer.html + /hacer/eligibility-and-requirements.html | Open "until February 15, 2027" | Not stated | amount = null. Aggregators claim a Hispanic-parent rule and a $100k amount, but neither appears on the official pages I read, so neither is encoded. |
| FS-21 | Union Plus Scholarship | https://www.unionplus.org/benefits/education/union-plus-scholarships | January 31, 2027 | "$1,000 to $4,000" | Union families only. Not limited to seniors. |
| FS-22 | American Indian College Fund (HS seniors) | https://collegefund.org/students/scholarships/ (browser fetch) | Opens Feb 1; priority review deadline May 31 (no year printed) | "average between $2,000 to $3,000" | 2027-05-31 comes from the yearly pattern on the page, the same approach as Coca-Cola. Tribal enrollment or descent is required. |
| FS-23 | National Washington Crossing Foundation Scholarship | https://www.gwcf.org/scholarship | Postmarked by January 15, 2027 | "$1,000 to $10,000" | Mail-in only. Must plan a government career. |
| FS-24 | Elks National Foundation Legacy Awards | https://www.elks.org/scholars/scholarships/Legacy.cfm (browser fetch) | February 1, 2027, 11:59 a.m. PT | Not stated on page | amount = null. Elks family only. |

## Round 3 (same day, 2026-12-17): deadlines Feb 1 to May 31, 2027

| ID | Name | URL read | Deadline on page | Amount on page | Doubts |
|---|---|---|---|---|---|
| FS-25 | NFB Scholarship Program | https://nfb.org/programs-services/scholarships-and-awards/scholarship-program (+ /scholarships) and https://scholarships.nfb.org/ (browser fetch) | "The application deadline is March 31" for the 2027 scholarship. Applications open Dec 1 | "$10,000" per winner, thirty awards | Gate: legally blind. Not limited to seniors. |
| FS-26 | Marine Corps Scholarship Foundation | https://www.mcsf.org/apply/ and https://www.mcsf.org/apply/eligibility/ | Open "annually from January 1 until March 1" | "average award is $5,000" per year | Status set to not_yet_open (window starts Jan 1). The date comes from a yearly pattern with no year printed. Gate: Marine or Navy Corpsman family. |
| FS-27 | AWS Foundation National Scholarships | https://www.aws.org/career-resources/students/scholarships/national-scholarships/ | 2027-2028 applications open; "deadline is March 1st" | "$2,500-$10,000+" | Welding programs only (gate). Some awards need AWS membership or financial need. The page doesn't say outright that high school seniors qualify; it only says your transcript "may be your high school". |
| FS-28 | Shawn Carter Foundation National Scholarship | https://shawncartersf.com/scholarship/ and homepage | "currently closed and will reopen on April 1st"; due April 30 | Up to $15,000 from admission to graduation (homepage) | Status not_yet_open, so it is NOT open during Jan 11-18 judging. April 30, 2027 comes from the yearly pattern. The $75k income line is listed as a requirement, but the FAQ calls it an average. |
| FS-29 | Ruth Cheatham Foundation Scholarship | https://www.ruthcheathamfoundation.org/scholarship | Open now "through March 31, 2027" | $2,000, $3,500 or $5,000 | Gate: cancer patient or survivor, ages 17-26. need_based was set because awards are "based on financial need". |
| FS-30 | ANS Incoming Freshman Scholarship | https://www.ans.org/scholarships/freshman/ and /scholarships/applications/ | "April 1" (no year printed; the applications page was updated Nov 16, 2026) | "$1,000/each", up to ten | The 3.5 GPA is listed among the selection requirements ("more than 3.5"). Winners must join ANS after starting college; that is not a prerequisite, so no gate. |

Round 3 tried and dropped:
- **TheDream.US Opportunity Scholarship**: deadline Jan 31, 2027, which is outside the Feb 1 to May 31 window.
- **AMS First-Year Undergraduate Scholarship**: only search snippets were seen (deadline Jan 31, 2027); outside the window and the page was not loaded.
- **NIAF Scholarship Program** (niaf.org, Mar 1, 2027): requires a paid NIAF membership, a one-club rule we were told to avoid.
- **PDK Scholarship**: search snippets say it requires Educators Rising or PDK membership; not loaded.
- **American Fire Sprinkler Association contest**: the senior contest ends Jan 1, 2027.
- **Foster Care to Success** (fc2success.org): the site now describes a CommunityNow workforce program; no national scholarship application found.
- **Fisher House Scholarships for Military Children**: militaryscholar.org redirected to fisherhouse.org, which gave no 2027 deadline.
- **Gloria Barron Prize** (barronprize.org/apply/, April 15 each year): left out because it is a service-project prize for ages 8-18, not a college scholarship for seniors.
- **SME Education Foundation**: the connection was closed (SSL error) on both fetch methods.
- **Ducks Unlimited** (404), **Cystic Fibrosis Scholarship Foundation** (site error 500), **Tylenol Future Care** (graduate and health-professions students only; 2027 date not posted), **Mensa** (closed Nov 15).

## Heritage checks for also_check (follow-up)

- **HSF**: the page confirms the program is for students who "identify as being of Hispanic heritage", of any race.
- **APIA**: the FAQ (https://apiascholars.org/scholarships/application-support/faq/) says awards go out "regardless of their ethnicity, national origin". There is no heritage rule.
- **Jackie Robinson Foundation**: neither /apply/ nor /apply/application-faqs/ states a race or heritage rule. The also_check field says so.

## Tried and dropped

- **Ron Brown Scholar Program** (ronbrown.org): the site served a bot check (sgcaptcha), so I skipped it as the rules require.
- **Horatio Alger National Scholarship** (horatioalger.org): the national $25,000 award is now for high school juniors. The senior awards are tied to specific colleges. The senior window is shown as Dec 1 to Feb 15 with no year, so I left it out.
- **Coolidge Scholarship** (coolidgescholars.org/eligibility/): the 2026-27 cycle is for juniors only (fall 2028 entry), so seniors cannot apply.
- **Cameron Impact Scholarship** (bryancameroneducationfoundation.org): the next application is for the Class of 2028, so it is not open to seniors.
- **College Board BigFuture Scholarships**: the page now lists only the Classes of 2028 and 2029 (juniors and sophomores).
- **Ronald McDonald House scholarships**: the old URL returned 404 and I did not find a current official page.
- **UNCF**: the general page has no single high school senior program with a date. The STEM Scholars page returned 404.
- **American Indian College Fund**: the page returned empty content and I did not retry with a browser.
- **Burger King (bkmclamorefoundation.org)**: the connection failed. I used the official administrator page at Scholarship America instead (FS-14).
- **AXA Achievement**: not attempted. I believe the program ended, but that is UNVERIFIED.
- **Regeneron STS**: skipped on purpose because it is a competition.
- **Mensa Foundation scholarships** (mensafoundation.org): closed November 15, 2026, so the deadline is not ahead.
- **KFC Foundation Scholarship** (kfcfoundation.org/scholarships/): the window is Jan 4 to Feb 8, 2027, but only KFC restaurant employees can apply. Too narrow for this list.
- **NSA Stokes Scholarship**: the official intelligencecareers.gov page returned "can't find the page".
- **Foot Locker Scholar Athletes**: no official 2027 page found. Search only returned aggregators.
- Note by Claude (2026-12-17, re-read https://www.ans.org/scholarships/freshman/): this scholarship page itself says "Last modified October 12, 2022" (the Nov 16, 2026 date above is for the separate applications page, which Claude did not re-read). FS-30 deadline_note now says to confirm the 2027 date. UNVERIFIED: the applications page date.

## Round 4 (2026-12-19): national awards open during judging

Checked on: 2026-12-19. AI assistance was used to read public sponsor pages and record these rules. Quotes are under 15 words. Application accounts and submissions were not tested.

| ID | Name | URL read | Deadline on page | Amount on page | Doubts |
|---|---|---|---|---|---|
| FS-31 | ACF Visionary Scholarship | https://americancollegefoundation.org/college-planning-visionary-scholarship-details/ and https://americancollegefoundation.org/ | "Spring Deadline (received by) March 15, 2027" | $1,000 to $2,500 | Five awards this round. No financial need test or citizenship rule stated. |
| FS-32 | Technology Addiction Awareness Scholarship | https://www.digitalresponsibility.org/technology-addiction-awareness-scholarship and https://www.digitalresponsibility.org/scholarships and https://www.grantpower.com/digital_app_materialize.cfm?id=unplug | "Deadline: January 30, 2027" | $1,000 | Gate: residency language differs in the form and terms. Do not infer residency from citizenship. |
| FS-33 | E-waste Scholarship | https://www.digitalresponsibility.org/ewaste-scholarship and https://www.digitalresponsibility.org/scholarships | "Deadline: April 30, 2027" | $1,000 | Gate: sponsor lists citizens or legal residents. Embedded terms unavailable, so verify before applying. |
| FS-34 | AMS First-Year Undergraduate Scholarship | https://www.ametsoc.org/ams/information-for/students/ams-scholarships-and-fellowships/ams-first-year-undergraduate-scholarship/ | "Applications are due on 31 January 2027" | "$2500 each year" for two years | Gate: specialized degree. No required major inferred from the form options. |
| FS-35 | David and Laura Miceli Business Scholarship | https://www.dar.org/outreach/scholarships/new-scholarships and https://www.dar.org/national-society/scholarships/general-information and https://blog.dar.org/2026/11/17/opening-doors-opportunity-through-dar-scholarships | "through January 31, 2027, at 11:59 p.m. Hawaii Time" | $5,000 once | Gate: service and exact field. The list includes accounting and economics as well as business and finance. |
| FS-36 | Richard and Elizabeth Dean Scholarship | https://www.dar.org/national-society/scholarships/merit-scholarship and https://www.dar.org/national-society/scholarships/general-information and https://blog.dar.org/2026/11/17/opening-doors-opportunity-through-dar-scholarships | "through January 31, 2027, at 11:59 p.m. Hawaii Time" | $5,000, renewable | Gate: degree required. The renewal GPA is lower than the initial minimum. |
| FS-37 | Scholarships for Military Children | https://fisherhouse.org/programs/scholarship-programs/scholarships-for-military-children/ | "February 10th, 2027" at 11:59 pm EST | $2,000 | Gate: military dependency and ID. Selection is tied to commissaries. |
| FS-38 | Heroes' Legacy Scholarship | https://fisherhouse.org/programs/scholarship-programs/heroes-legacy-scholarship/ | "February 10th, 2027" at 11:59 pm EST | Varies with donations and royalties | Gate: specific service and loss or disability rules. No fixed amount. |
| FS-39 | Vegetarian Resource Group Scholarship | https://www.vrg.org/student/scholar.htm | "Deadline is February 20, 2027" | One $10,000 and five $5,000 awards plus runner-up prizes | Gate: active promotion of veganism. Runner-up amounts not listed. |
| FS-40 | AFA Teen Alzheimer's Awareness Scholarship | https://alzfdn.org/scholarship/ | "Deadline is March 1st, 2027 at 5:00pm EST" | Not stated | Gate: residency and immediate enrollment. No amount stated on the form. |

### Rechecks on 2026-12-19

- **FS-20**: https://www.mcdonalds.com/us/en-us/community/hacer.html and https://www.mcdonalds.com/us/en-us/community/hacer/eligibility-and-requirements.html list February 15, 2027 and "under 21 years old". Gate age and full-time eligibility. Neither page states a heritage rule.
- **FS-30**: https://www.ans.org/scholarships/applications/ requires "an interest in nuclear science and technology" for incoming freshmen. Gate this. Both that page and https://www.ans.org/scholarships/freshman/ list April 1 without a year. Confirm the cycle before applying.
- **FS-16**: moved the existing income, work and school requirements into the gate. Source date unchanged.
