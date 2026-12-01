import { Html, Head, Main, NextScript } from "next/document";

import {
  AUTHOR_NAME,
  COMPANY_NAME,
  HOME_OG_IMAGE_URL,
  JOB_TITLE,
  SITE_DESCRIPTION,
  SITE_URL,
  UNIVERSITY_NAME,
} from "../lib/constants";

// Search engine ownership tokens (set in Vercel env, then redeploy).
const GOOGLE_VERIFICATION = process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION;
const BING_VERIFICATION = process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION;

export default function Document() {
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "Person",
    name: AUTHOR_NAME,
    alternateName: "Harry Akbar",
    url: SITE_URL,
    image: HOME_OG_IMAGE_URL,
    description: SITE_DESCRIPTION,
    jobTitle: JOB_TITLE,
    address: {
      "@type": "PostalAddress",
      addressCountry: "SG",
      addressLocality: "Singapore",
    },
    worksFor: {
      "@type": "Organization",
      name: COMPANY_NAME,
    },
    alumniOf: {
      "@type": "EducationalOrganization",
      name: UNIVERSITY_NAME,
    },
    knowsAbout: [
      "React",
      "Next.js",
      "TypeScript",
      "Node.js",
      "Go",
      "PostgreSQL",
      "Web Performance",
      "Core Web Vitals",
      "Accessibility",
    ],
    sameAs: [
      "https://linkedin.com/in/harryakbaram",
      "https://github.com/harryakbar",
      "https://leetcode.com/harryakbaram/",
    ],
  };

  return (
    <Html lang="en">
      <Head>
        {GOOGLE_VERIFICATION && (
          <meta name="google-site-verification" content={GOOGLE_VERIFICATION} />
        )}
        {BING_VERIFICATION && (
          <meta name="msvalidate.01" content={BING_VERIFICATION} />
        )}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
