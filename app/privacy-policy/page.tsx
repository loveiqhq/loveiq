import type { Metadata } from "next";
import Link from "next/link";
import WNavSection from "@features/landing/ui/white/WNavSection";
import WFooterSection from "@features/landing/ui/white/WFooterSection";
import { pageMetadata } from "@shared/seo/page-metadata";

export const metadata: Metadata = pageMetadata({
  path: "/privacy-policy",
  title: "Privacy Policy | LoveIQ",
  description: "LoveIQ Privacy Policy - How we collect, use, and protect your personal data.",
});

export default function PrivacyPolicyPage() {
  return (
    <>
      <style>{"html,body{background:#ffffff;}"}</style>
      <WNavSection />
      <main className="min-h-screen bg-white px-4 pt-32 pb-20 sm:pt-40">
        <article className="mx-auto max-w-3xl">
          <h1 className="font-serif font-light text-[#161021] mb-10" style={{ fontSize: "36px" }}>
            Privacy Policy
          </h1>

          <div
            className="font-sans space-y-8 text-gray-600 leading-relaxed"
            style={{ fontSize: "18px" }}
          >
            {/* Section 1 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">
                1. Controller and Data Protection Officer
              </h2>
              <p className="mb-4">
                Applied Psychometrics UG (haftungsbeschränkt)
                <br />
                Hasenheide 62
                <br />
                10967 Berlin
                <br />
                Germany
              </p>
              <p className="mb-4">
                Managing Director: Marcus Börner
                <br />
                Email:{" "}
                <a
                  href="mailto:hello@loveiq.org"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  hello@loveiq.org
                </a>
              </p>
              <p className="mb-4">
                (&quot;LoveIQ&quot;, &quot;Applied Psychometrics&quot;, &quot;we&quot;,
                &quot;us&quot;)
              </p>
              <h3 className="text-gray-900 font-medium mb-2">Data protection officer</h3>
              <p>
                Eman Čičkušić, reachable at{" "}
                <a
                  href="mailto:ec@loveiq.org"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  ec@loveiq.org
                </a>{" "}
                or by post to the address above, marked &quot;Data protection officer&quot;.
              </p>
            </section>

            {/* Section 2 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">2. Scope of this Privacy Policy</h2>
              <p>
                This Privacy Policy applies to the LoveIQ and Applied Psychometrics platform,
                including the Libido Blueprint, our website, mobile applications, surveys,
                psychometric tools, reports, Mira, subscription services and any related digital
                services (&quot;Platform&quot;). We process personal data in compliance with the
                General Data Protection Regulation (GDPR), the German Federal Data Protection Act
                (BDSG), and all applicable EU data-protection laws.
              </p>
            </section>

            {/* Section 3 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">3. Categories of Personal Data</h2>
              <p className="mb-4">We process the following categories of personal data:</p>

              <h3 className="text-gray-900 font-medium mb-2">3.1 Account and Identity Data</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>Email address</li>
                <li>Login credentials</li>
                <li>User ID</li>
              </ul>

              <h3 className="text-gray-900 font-medium mb-2">3.2 Psychometric and Survey Data</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>Answers to psychometric questionnaires</li>
                <li>
                  Personality, attachment, relationship and sexuality-related self-descriptions
                </li>
                <li>Emotional, behavioral and relational self-assessments</li>
                <li>
                  Answers about your mood, worry and stress (short standard checks), and about
                  health and life circumstances that can affect desire
                </li>
              </ul>
              <p className="mb-4">
                These data qualify as special categories of personal data under Art. 9 GDPR,
                including data about your sex life and your health.
              </p>

              <h3 className="text-gray-900 font-medium mb-2">3.3 Usage and Technical Data</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>IP address</li>
                <li>Device and browser information</li>
                <li>Time and date of access</li>
                <li>Interaction logs</li>
                <li>Whether our emails were opened and their links clicked</li>
                <li>
                  The country your internet connection comes from, looked up from your IP address
                  when you finish the survey. It sets your report&apos;s regional price.
                </li>
                <li>Your browser&apos;s time zone, so our emails reach you at a sensible hour</li>
                <li>
                  Where your visit came from: the campaign details in the link you clicked, the
                  click ID that Google or Meta adds to the link and the name of the website that
                  sent you to us
                </li>
              </ul>

              <h3 className="text-gray-900 font-medium mb-2">3.4 Payment Data</h3>
              <p className="mb-4">
                We do not store full payment data. Payments are processed by external payment
                providers (e.g. Stripe). We receive transaction references, payment status and
                subscription IDs.
              </p>

              <h3 className="text-gray-900 font-medium mb-2">
                3.5 Mira, our AI coach for body confidence (beta)
              </h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>What you write to Mira, which concerns your sex life and often your health</li>
                <li>
                  With a free Mira account: your email address, the name, gender and country you
                  give, your coaching style, settings and time zone, the consents you gave with
                  their date and wording, and the chats Mira saves while &quot;Remember our
                  conversations&quot; is on
                </li>
                <li>
                  Without an account, the chat Mira keeps once you agree to it, with a random id
                  from your browser
                </li>
                <li>
                  If you connect WhatsApp to your Mira account: your chat with Mira there, which
                  WhatsApp (Meta) carries, and the id WhatsApp makes for you and us, never your
                  phone number
                </li>
                <li>
                  Your LoveIQ test result, only if you choose to let Mira use it to tailor your
                  coaching
                </li>
                <li>
                  If you choose to take it, your answers to Mira&apos;s body check (ten statements
                  of the Body Appreciation Scale-2, at the start and after four weeks)
                </li>
                <li>
                  Your ratings and feedback, and labels about your chats that never contain your
                  words: which of Mira&apos;s questions you answered, a new chat&apos;s topic, when
                  Mira suggested a doctor or therapist and when she showed support lines
                </li>
                <li>
                  The text of a reply you rate, only if you allow Mira&apos;s team to read the
                  replies you rate
                </li>
              </ul>
              <p className="mb-4">
                What you share with Mira about your sex life and health is a special category of
                personal data under Art. 9 GDPR, which we process only with your explicit consent.
                On Mira&apos;s pages, our analytics tools (section 7.4) also see what you write in
                the chat.
              </p>
              <p className="mb-4">
                Mira is only for adults. If you tell Mira you are under 18, she stops coaching for
                good on that account or in that browser, turns her emails off and deletes the chats
                saved in that account. In a browser without an account, the chat there is cleared.
                Everything about Mira, including who receives what, is in{" "}
                <Link
                  href="/mira/privacy"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  How Mira handles your data
                </Link>
                .
              </p>

              <h3 className="text-gray-900 font-medium mb-2">
                3.6 A free talk with one of our experts
              </h3>
              <p className="mb-4">
                Near the end of one version of our survey, we ask if you&apos;d like a free talk
                with one of our experts about improving your sex life. If you say yes, we ask for
                your phone number so we can call you to set it up.
              </p>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>Your answer to that question</li>
                <li>Your phone number, if you say yes</li>
              </ul>
              <p className="mb-4">
                We use your number only to call you about the talk you asked for. Your request goes
                to a private channel that a few people on our team can read, among them the people
                who set up the talks, with your first name, phone number and country (section 7.7).
                Before the call, we read your survey answers so the talk fits you. They stay in our
                own system, not in Slack. If you change your mind, write to us at{" "}
                <a
                  href="mailto:hello@loveiq.org"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  hello@loveiq.org
                </a>
                : we won&apos;t call, and we&apos;ll delete your number and your request.
              </p>

              <h3 className="text-gray-900 font-medium mb-2">3.7 The Libido Blueprint</h3>
              <p className="mb-4">
                The Libido Blueprint is our survey about sexual desire, on our website
                appliedpsychometrics.org. When you finish it, we keep:
              </p>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Your answers, those in your own words too, with Mira&apos;s follow-up questions
                </li>
                <li>Your result and your report</li>
                <li>Your email address and, if you give it, your name, apart from your answers</li>
                <li>When you gave your consent, and its wording</li>
                <li>The ad, email or website that brought you</li>
                <li>
                  What you ask us for: our newsletter, a State of Desire code, a reminder to take
                  the survey again, help finding a therapist, or a note when a guide is ready
                </li>
                <li>Your answer, if you tell us what held you back from the full report</li>
                <li>Which emails we sent you, and whether you opened or clicked them</li>
                <li>Which report came before, if you took it before with the same email address</li>
              </ul>
              <p className="mb-4">
                Two kinds of answers aren&apos;t used for your result or your report: what you write
                in your own words, and the closing questions (what you&apos;d like to change, which
                help you&apos;d want, and how you liked the survey). They help us understand what
                brings people here and decide what to build next.
              </p>
              <p className="mb-4">
                If you ask us for a therapist, a few people on our team look for one who fits you
                and write to you by email. A therapist gets nothing about you unless you agree
                first.
              </p>
              <p className="mb-4">
                We also send you emails about the report and the survey: up to eight in the week
                after the survey, and up to four in the week after you buy the full report, the last
                of them asking for a review. They come whether or not you switch on hints and
                insights. Once you buy it, the offers stop. Every one of these emails has a link
                that stops them all. They don&apos;t say what you answered or what your report
                found. We count how many readers buy after an email, to see which ones help. If you
                don&apos;t buy, the last one asks what held you back. Your answer helps us improve
                the survey and the report.
              </p>
              <p>
                If you press Pause, your answers stay in that browser, so you can continue within 7
                days. &quot;Start over&quot; removes them. The survey is only for adults: if you
                enter an age under 18, it ends and your answers don&apos;t reach our database.
                PostHog has what you tapped until then, without your name or email address (section
                7.4).
              </p>
            </section>

            {/* Section 4 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">4. Purposes of Processing</h2>
              <p className="mb-4">We process personal data for the following purposes:</p>
              <ul className="list-disc list-inside space-y-1">
                <li>Creating and managing user accounts</li>
                <li>Delivering psychometric reports and insights</li>
                <li>
                  Coaching conversations with Mira, her daily emails if you keep them on, and
                  measuring whether Mira helps
                </li>
                <li>Personalizing content and user experience</li>
                <li>Setting up a free talk with one of our experts, if you ask for one</li>
                <li>Operating subscriptions and paid content</li>
                <li>Fraud prevention and platform security</li>
                <li>Customer support</li>
                <li>Legal and accounting compliance</li>
                <li>Scientific and statistical improvement of our platform</li>
              </ul>
            </section>

            {/* Section 5 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">
                5. Legal Bases for Processing (Art. 6 &amp; 9 GDPR)
              </h2>
              <p className="mb-4">We rely on the following legal bases:</p>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>Account and service delivery: Art. 6(1)(b) GDPR (contract)</li>
                <li>Technical operation and security: Art. 6(1)(f) GDPR (legitimate interest)</li>
                <li>
                  Marketing communications: Art. 6(1)(a) GDPR (consent), except the emails about
                  your Libido Blueprint report below
                </li>
                <li>
                  Processing of sensitive psychometric, sexual, relationship and health data,
                  including your answers about mood, worry and stress: Art. 9(2)(a) GDPR (explicit
                  consent)
                </li>
                <li>
                  Making your Libido Blueprint answers anonymous for research and statistics
                  (section 5a): Art. 6(1)(f) GDPR (legitimate interest in research on desire and
                  relationships) and Art. 9(2)(j) GDPR with § 27 BDSG. Once anonymous, the data is
                  no longer personal data.
                </li>
                <li>
                  What you ask us for in the Libido Blueprint (a State of Desire code, a reminder,
                  help finding a therapist, or a note when a guide is ready): Art. 6(1)(a) and Art.
                  9(2)(a) GDPR (explicit consent)
                </li>
                <li>
                  Emails about your Libido Blueprint report, with offers and a request for a review:
                  Art. 6(1)(f) GDPR (legitimate interest in telling you what the full report holds
                  and in hearing how it was). You can stop them at any time with the link in each,
                  or object under Art. 21 GDPR using the contact details in section 1.
                </li>
                <li>
                  Your answer, if you tell us what held you back from the Libido Blueprint&apos;s
                  full report: Art. 6(1)(f) GDPR (legitimate interest in improving the survey and
                  the report)
                </li>
                <li>
                  Mira: coaching on what you share about your sex life and health, and keeping the
                  text of replies you rate if you allow it: Art. 6(1)(a) and Art. 9(2)(a) GDPR
                  (explicit consent); your Mira account, sign-in and Mira&apos;s emails: Art.
                  6(1)(b) GDPR (contract)
                </li>
                <li>
                  A free talk with one of our experts, if you ask for one: Art. 6(1)(a) and Art.
                  9(2)(a) GDPR (explicit consent)
                </li>
                <li>Legal compliance: Art. 6(1)(c) GDPR</li>
              </ul>
              <p>You may withdraw consent at any time with effect for the future.</p>
            </section>

            {/* Section 5a */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">5a. Research and Statistics</h2>
              <p className="mb-4">
                We may use your Libido Blueprint answers for research on desire and relationships
                and to publish statistics, for example how common a pattern is among people your
                age. Before we do, we remove what identifies you: your name, your email address,
                your report&apos;s link and anything you wrote in your own words. Published results
                describe groups, not single people.
              </p>
              <p>
                We don&apos;t ask for your consent for this. German law allows it for research and
                statistics, under strict conditions (§ 27 BDSG). You can say no at any time by
                writing to{" "}
                <a
                  href="mailto:ec@loveiq.org"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  ec@loveiq.org
                </a>
                . Your report and our service don&apos;t change if you do.
              </p>
            </section>

            {/* Section 6 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">6. Automated Processing and AI</h2>
              <p className="mb-4">
                We use automated systems, including artificial intelligence, to analyze your inputs
                and generate psychometric reports. This processing:
              </p>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>Does not produce legal effects</li>
                <li>Does not replace professional diagnosis</li>
                <li>Is used exclusively to deliver the requested services</li>
              </ul>
              <p className="mb-4">
                Mira, our AI coach, writes her replies and her daily emails with an AI model
                (Claude, made by Anthropic) from what you write to her. Her replies are generated
                automatically, have no legal effect and are not a diagnosis or treatment. A message
                that suggests you may be in danger is answered with support lines without the AI
                model.
              </p>
              <p className="mb-4">
                In the Libido Blueprint, the same AI model reads each of the two answers you write
                in your own words, so Mira can ask you one follow-up question about it. It gets that
                answer and whether you have a partner. An answer that mentions self-harm is met with
                support lines without the AI model. Your scores come from fixed rules, not from the
                AI model. Once your full report is open, the model writes a short paragraph for each
                of your reasons. For that it gets sentences our system picks from your answers and
                scores, and your gender. It doesn&apos;t get your name or your email address.
              </p>
              <p>We do not use your data to train public or third-party AI models.</p>
            </section>

            {/* Section 7 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">7. Recipients of Data</h2>
              <p className="mb-4">
                We disclose your personal data to the following categories of recipients. With the
                exceptions noted in sections 7.4, 7.5 and 7.10, all recipients act as our processors
                under data-processing agreements in accordance with Art. 28 GDPR.
              </p>

              <h3 className="text-gray-900 font-medium mb-2">7.1 Infrastructure and hosting</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Amazon Web Services EMEA SARL (Luxembourg) - hosting of our website, our database
                  and sign-in, file storage and server logs, in Frankfurt, Germany. It also hosts
                  our short-lived counters there, for example against abuse and duplicate emails.
                  Our pages reach you through Amazon CloudFront, from its location nearest to you.
                  Amazon Web Services belongs to a US group: EU-US Data Privacy Framework and EU
                  Standard Contractual Clauses.
                </li>
                <li>
                  Supabase Inc. and Vercel Inc. - our database and hosting until 4 December 2026. On
                  6 December 2026 we deleted our database at Supabase and our website at Vercel,
                  with the encrypted backups Vercel stored. We keep a final encrypted copy of that
                  database in our own backup storage at Amazon Web Services in Frankfurt. Like our
                  other backups, it is deleted within 30 days (section 9).
                </li>
                <li>
                  Upstash Inc. (USA / EU) - kept our short-lived counters until 6 December 2026. We
                  deleted our databases there that day.
                </li>
              </ul>

              <h3 className="text-gray-900 font-medium mb-2">7.2 Payments</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Stripe Payments Europe Ltd. (IE) - payment processing, anti-fraud, invoicing
                </li>
              </ul>

              <h3 className="text-gray-900 font-medium mb-2">7.3 Email delivery</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Amazon Web Services EMEA SARL (Luxembourg) - sends our emails with Amazon Simple
                  Email Service (SES), in Frankfurt, Germany. The same safeguards as in 7.1 apply.
                </li>
                <li>
                  Resend Inc. (USA) - sent our emails until 5 December 2026. We closed that account
                  on 6 December 2026.
                </li>
              </ul>
              <p className="mb-4">
                Our emails contain a small tracking image, and their links pass through an Amazon
                tracking address before they reach our website. When you open one of our emails with
                images on, or click one of its links, Amazon SES records it. It also records your IP
                address and details of your device and email app. For the emails about your report,
                we keep our own record of each email too. It says whether the email was delivered,
                opened and clicked, and when, and it is linked to your survey submission. Our record
                does not include your IP address, your device or which link you clicked. We use it
                to see which emails are useful and to make them better. Our legal basis is our
                legitimate interest (Art. 6(1)(f) GDPR). Mira&apos;s daily emails come with a free
                Mira account, at most one a day; you can stop them with the link in each email or in
                Mira&apos;s settings, and pause them or get fewer after signing in from that link.
                For them we record the same way whether each email was delivered and first opened,
                linked to your Mira account, to see which kinds of email help. Some email apps load
                images by themselves, so an email can count as opened without being read. To avoid
                tracking, turn off image loading in your email app. You can also visit our website
                directly instead of clicking a link, or unsubscribe with the link in our emails. You
                may object under Art. 21 GDPR using the contact details in section 1.
              </p>
              <p className="mb-4">
                If you do not unlock your full LoveIQ report, we may email you once to ask why,
                usually a few hours after your result. Each answer in that email is a link. When you
                tap one, we keep the reason you chose with your survey submission, together with the
                device type and any tags or words you choose to add, and we unlock your full report
                for free. We use your answer only to improve LoveIQ. We send this email on the basis
                of your consent to our emails where you gave it, and otherwise of our legitimate
                interest in understanding why people do not buy and improving our offer (Art.
                6(1)(a) and (f) GDPR). Your answer is deleted with your survey data. You can
                unsubscribe with the link in the email, and you may object under Art. 21 GDPR using
                the contact details in section 1.
              </p>

              <h3 className="text-gray-900 font-medium mb-2">7.4 Analytics and product insight</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Google Ireland Ltd. - Google Analytics 4 (loaded on all visits; it sets cookies
                  only with your consent)
                </li>
                <li>
                  Microsoft Ireland Operations Ltd. - Microsoft Clarity, heatmaps and session
                  recording (loaded on all visits; Microsoft acts as an independent controller)
                </li>
                <li>
                  PostHog Inc. (USA / EU) - product analytics and session replay (loaded on all
                  visits)
                </li>
              </ul>
              <p className="mb-4">
                We also record how our own pages are used - which sections were opened, how long a
                report was read, where a visit stopped - in our own database on our own
                infrastructure. This is first-party measurement: it sets no cookie and reads nothing
                stored on your device. If you decline cookies, the steps of one visit are linked
                only by a random number that exists while the page is open. Google Analytics and
                Google Ads also receive our measurement events on every visit. If you decline
                cookies, Google receives them without cookies or identifiers (Google&apos;s consent
                mode), only to count and estimate visits and purchases. Your cookie choice decides
                whether Google may set cookies and use identifiers. This measurement is carried out
                on the basis of our legitimate interest in understanding and improving the service
                (Art. 6(1)(f) GDPR) and therefore does not depend on your cookie choice. You may
                object to this processing at any time under Art. 21 GDPR using the contact details
                in section 1.
              </p>
              <p className="mb-4">
                PostHog also keeps two copies for us: of part of our database, and of our payment
                records at Stripe. They hold your answers and results, your name and email address,
                what you ask us for, your payments and how you use our pages. The name you give in
                the Libido Blueprint&apos;s survey stays out of them. We use these copies for
                statistics on how our services work, so we can improve them. PostHog gets them
                whatever you choose in the cookie banner. It stores them in the EU (Frankfurt) and
                may use them only for us. Our legal bases are our legitimate interest in improving
                our services (Art. 6(1)(f) GDPR) and, for answers about your sex life or your
                health, Art. 9(2)(j) GDPR with § 27 BDSG. You may object at any time under Art. 21
                GDPR, using the contact details in section 1.
              </p>
              <p className="mb-4">
                These tools also run on the pages of Mira, our AI coach. There, PostHog and
                Microsoft Clarity also see what you and Mira write in the chat, as it appears on the
                page. Mira&apos;s notice says so, and so does the tick before a first chat without
                an account. Mira also keeps her own log of steps, and the parts of our guides you
                use are counted in it. Without an account, a random id in a cookie on your browser
                links it and counts your free messages.
              </p>
              <p className="mb-4">
                The Libido Blueprint&apos;s pages are on appliedpsychometrics.org. There, Google
                Analytics, PostHog and Microsoft Clarity load only after you say yes to analytics in
                the cookie banner. The legal basis is your consent (Art. 6(1)(a) and, for your
                answers, Art. 9(2)(a) GDPR).
              </p>
              <p className="mb-4">
                The survey, your report, the page after the payment and the one where you tell us
                what held you back are the exception: PostHog records them whatever you chose in the
                banner. If someone sends you the link to their report, PostHog records your visit
                too, with that report. Our legal bases are our legitimate interest in seeing how the
                survey and the report are used, so we can improve them (Art. 6(1)(f) GDPR) and, for
                answers about your sex life or your health, Art. 9(2)(j) GDPR with § 27 BDSG. You
                may object at any time under Art. 21 GDPR, using the contact details in section 1.
              </p>
              <p className="mb-4">
                You can take back your yes to cookies at any time. Use &quot;Cookie settings&quot;
                before the first question, on the last page of your report, or at{" "}
                <a
                  href="https://appliedpsychometrics.org/cookie-settings"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  appliedpsychometrics.org/cookie-settings
                </a>
                . The tools then stop, apart from PostHog in the survey and your report, and we
                remove what they kept in your browser. If you object to PostHog&apos;s recording, we
                delete what PostHog holds about you. It would record your next visit to your report
                again, so we can delete your answers and your report too, if you want that.
              </p>
              <p className="mb-4">
                Without a yes to cookies, these pages keep only two cookies: one with your choice
                and one that protects our forms. PostHog then keeps nothing on your device. If you
                pause the survey or start a purchase, your browser also keeps what it needs to pick
                that up again. If you tap an answer in one of our emails, a third cookie (
                <code>lb_answer</code>) keeps that answer until we have it, for an hour at most.
                Scripts on the page can&apos;t read it.
              </p>
              <p className="mb-4">
                PostHog records what you see and tap in the survey and your report: the questions,
                the answers you tap, Mira&apos;s follow-up questions and your report. That includes
                what they say about your sex life and your mood. The recordings don&apos;t show the
                words you type, but Mira&apos;s follow-up question may repeat some of them. If you
                write about self-harm, abuse or feeling unsafe, Mira shows you support lines
                instead, and PostHog records that too. When you finish the survey, PostHog links the
                recording to your email address. It can link later visits to your report to that
                address too, even if someone else opens its link. After a yes to cookies it also
                records the pages before the first question, and links your visits in that browser.
                It deletes the recordings after 30 days. Its list of what you tapped and saw stays
                until you ask us to delete your data. If you stopped before giving your email
                address, that list doesn&apos;t show who you are, so we can&apos;t find it for you.
                We use all this to see where people get stuck and to improve the survey and the
                report.
              </p>
              <p className="mb-4">
                Google Analytics and Microsoft Clarity don&apos;t get your answers. Clarity records
                the layout of your report, the shapes of its charts included, and where you tap and
                scroll, but not its words. If you buy the full report, our server tells PostHog, and
                after a yes to cookies Google Analytics too. If you buy a guide there, it tells both
                only after that yes. PostHog gets your email address with it.
              </p>
              <p className="mb-4">
                We count some things ourselves, whatever you choose: visits to the start page,
                surveys started, how far people get in the survey and in the free report, the ad or
                website that brought you, and presses on the guide&apos;s button in your report.
                After a yes, a cookie of ours with a random ID links your visits for up to a year.
                We remove it when you take that yes back.
              </p>

              <h3 className="text-gray-900 font-medium mb-2">7.5 Advertising and attribution</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Google Ireland Ltd. - Google Ads conversion tracking. A conversion is sent for
                  every purchase; without your consent it is sent without cookies or identifiers
                  (Google&apos;s consent mode). The Google Ads tag itself loads on every visit and
                  may set a measurement cookie (<code>_gcl_au</code>) before you answer the cookie
                  banner. The tag isn&apos;t used on the Libido Blueprint&apos;s pages. For Google
                  Ads, Google acts as an independent controller.
                </li>
              </ul>

              <h3 className="text-gray-900 font-medium mb-2">7.6 Consent management</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Our own cookie banner, with no outside provider. Your choice is kept in a cookie
                  on your device (<code>cookieyes-consent</code>, 12 months) and, as proof of
                  consent (Art. 7(1) and Art. 6(1)(c) GDPR), in our own database: a random ID, what
                  you chose, the banner version, the date and time, your country and the first part
                  of the page address. No IP address.
                </li>
              </ul>

              <h3 className="text-gray-900 font-medium mb-2">7.7 Internal operations</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Slack Technologies Ltd. (IE) - our team&apos;s messaging. It receives alerts about
                  technical problems, and posts that let the team follow sign-ups and returns: one
                  for each finished survey, and a note when a reader comes back to their report. It
                  also receives your request if you ask for a free talk with one of our experts or
                  for a therapist. Slack can process this data in the USA, under the EU-US Data
                  Privacy Framework and the EU Standard Contractual Clauses.
                </li>
              </ul>
              <p className="mb-4">
                These posts show your email address masked (for example a***@example.com), where
                your visit came from, the landing page you saw, your device type, your country (from
                your internet connection), how far you got and how long each step took. A note about
                a return also shows what brought you back and how long you read. They never contain
                your answers. If you have asked us to restrict the processing of your data, you are
                left out of them. Purchases, contact requests and feedback on a report also reach
                the team in Slack, with your email address masked. Our legal basis is our legitimate
                interest in following and improving our service (Art. 6(1)(f) GDPR).
              </p>
              <p className="mb-4">
                A request for a free talk with one of our experts is different: we need it to call
                you. It goes to a private channel that only a few people on our team can read, with
                your first name, phone number and country, and your email address masked. Its legal
                basis is your consent (section 5).
              </p>
              <p className="mb-4">
                If you ask us for a therapist in the Libido Blueprint, your name and email address
                go to that private channel, so we can write to you. The post says nothing about your
                answers. Its legal basis is your consent (section 5).
              </p>
              <p className="mb-4">
                If you ask for a State of Desire code in the Libido Blueprint, we email it to you.
                If one of us has to send it by hand, your email address goes to the team in Slack in
                full. The post says nothing about your answers. Its legal basis is your consent
                (section 5).
              </p>

              <h3 className="text-gray-900 font-medium mb-2">7.8 Reviews and social proof</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Trustpilot A/S (DK) - collection, verification, and display of customer reviews
                  (consent-gated)
                </li>
              </ul>

              <h3 className="text-gray-900 font-medium mb-2">7.9 AI model</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Anthropic Ireland, Limited (IE) and Anthropic, PBC (USA) - the AI model (Claude)
                  that writes Mira&apos;s replies and daily emails, her follow-up questions in the
                  Libido Blueprint and the short paragraphs in its full report. It receives what you
                  write to Mira and the context she needs: your coaching style and, with an account,
                  your name, gender, country and, if you allow it, your LoveIQ result. What it
                  receives from the Libido Blueprint is in section 6. Anthropic stores this data in
                  the USA and may process it in the USA, Europe, Asia or Australia, under the EU
                  Standard Contractual Clauses. It deletes the data within 30 days. If its automated
                  safety systems flag a conversation, it may keep it for up to 2 years. Anthropic
                  may not use the data to train its models.
                </li>
              </ul>

              <h3 className="text-gray-900 font-medium mb-2">7.10 Sign-in with Google</h3>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>
                  Google Ireland Ltd. - &quot;Continue with Google&quot; for a Mira account, only if
                  you choose it: Google confirms your email address to us, and so learns that you
                  signed in to Mira. For your Google account, Google is an independent controller.
                </li>
              </ul>

              <p>
                A current Record of Processing Activities (Art. 30 GDPR) and the list of standard
                contractual clauses for non-EU processors can be requested from{" "}
                <a
                  href="mailto:hello@loveiq.org"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  hello@loveiq.org
                </a>
                .
              </p>
            </section>

            {/* Section 8 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">8. International Data Transfers</h2>
              <p className="mb-4">
                Some service providers may process data outside the EU/EEA. Where this occurs, we
                ensure protection through:
              </p>
              <ul className="list-disc list-inside space-y-1">
                <li>
                  Adequacy decisions of the European Commission, for example for the United Kingdom
                  and US companies certified under the EU-US Data Privacy Framework
                </li>
                <li>EU Standard Contractual Clauses</li>
                <li>Additional technical and organizational safeguards</li>
              </ul>
            </section>

            {/* Section 9 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">9. Storage Period</h2>
              <p className="mb-4">We store your data:</p>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>For the duration of your account</li>
                <li>Up to 30 days after deletion of your account</li>
                <li>Longer if required by tax or commercial law</li>
              </ul>
              <p className="mb-4">Pseudonymized statistical data may be stored longer.</p>
              <p className="mb-4">
                If you asked for a free talk with one of our experts, we keep your phone number with
                your survey answers until you ask us to delete them. When you do, we also delete
                your request in Slack.
              </p>
              <p className="mb-4">
                The Libido Blueprint: we keep what section 3.7 lists until you ask us to delete it.
                When you do, we also delete what PostHog holds about you, and your State of Desire
                and therapist requests in Slack. We then keep only your payment records, for as long
                as tax law requires, and when you gave your consent.
              </p>
              <p className="mb-4">
                Mira: without an account, your chat stays in your browser and, once you agree to it,
                Mira keeps it too, until you delete it on the chat page and at most 12 months after
                its last message. With an account, Mira saves your chats while &quot;Remember our
                conversations&quot; is on. If you turn it off, she stops saving new chats. Saved
                chats stay until you delete them or your account, and at most 12 months after the
                last message you wrote. Body check answers stay until you delete your Mira account.
              </p>
              <p>
                Mira&apos;s log of labels, ratings, feedback and the text of replies you let us read
                is deleted after 12 months. A Mira sign-in whose sign-up was never finished is
                deleted after 24 hours. Copies in our database backups are kept for up to 30 days.
              </p>
            </section>

            {/* Section 10 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">10. Your Rights</h2>
              <p className="mb-4">You have the right to:</p>
              <ul className="list-disc list-inside mb-4 space-y-1">
                <li>Access your data (Art. 15 GDPR)</li>
                <li>Rectification (Art. 16 GDPR)</li>
                <li>Erasure (Art. 17 GDPR)</li>
                <li>Restriction (Art. 18 GDPR)</li>
                <li>Data portability (Art. 20 GDPR)</li>
                <li>Object to processing (Art. 21 GDPR)</li>
                <li>Withdraw consent at any time</li>
              </ul>
              <p>
                Requests can be sent to:{" "}
                <a
                  href="mailto:hello@loveiq.org"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  hello@loveiq.org
                </a>{" "}
                or to our data protection officer at{" "}
                <a
                  href="mailto:ec@loveiq.org"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  ec@loveiq.org
                </a>
                . A request for access, a copy or deletion covers all your data, including your Mira
                and Libido Blueprint data.
              </p>
            </section>

            {/* Section 11 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">11. Right to Lodge a Complaint</h2>
              <p>
                You may lodge a complaint with any EU supervisory authority, in particular: Berlin
                Commissioner for Data Protection and Freedom of Information{" "}
                <a
                  href="https://www.datenschutz-berlin.de"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#C2410C] underline hover:text-[#fe6839] transition-colors"
                >
                  https://www.datenschutz-berlin.de
                </a>
              </p>
            </section>

            {/* Section 12 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">
                12. Data Protection Impact Assessment (Art. 35 GDPR)
              </h2>
              <p className="mb-4">
                Because LoveIQ processes sensitive psychological, sexual and relational data using
                automated analysis, we have conducted a Data Protection Impact Assessment (DPIA),
                with its own parts for Mira and the Libido Blueprint.
              </p>
              <p className="mb-4">The DPIA includes:</p>
              <ul className="list-disc list-inside space-y-1">
                <li>Risk assessment</li>
                <li>Data minimization</li>
                <li>Encryption</li>
                <li>Access controls</li>
                <li>Pseudonymization</li>
                <li>User consent management</li>
              </ul>
            </section>

            {/* Section 13 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">13. Security Measures</h2>
              <p className="mb-4">
                We apply technical and organizational security measures including:
              </p>
              <ul className="list-disc list-inside space-y-1">
                <li>Encryption in transit and at rest</li>
                <li>Role-based access controls</li>
                <li>Logging and monitoring</li>
                <li>Regular security reviews</li>
              </ul>
            </section>

            {/* Section 14 */}
            <section>
              <h2 className="text-gray-900 font-semibold mb-4">14. Changes</h2>
              <p>
                We may update this Privacy Policy from time to time. Users will be informed of
                material changes.
              </p>
            </section>
          </div>
        </article>
      </main>
      <WFooterSection />
    </>
  );
}
