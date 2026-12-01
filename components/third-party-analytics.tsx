import Script from "next/script";

// Optional analytics. Each loads only when its ID is set in the Vercel env
// (NEXT_PUBLIC_* values are baked in at build time, so redeploy after adding).
//   NEXT_PUBLIC_CLARITY_ID           Microsoft Clarity: heatmaps + session replays
//   NEXT_PUBLIC_LINKEDIN_PARTNER_ID  LinkedIn Insight Tag: visitor job titles,
//                                    companies and seniority (aggregated)

// Only allow plain IDs so a bad env value can't inject script.
const CLARITY_ID = /^[a-z0-9]{6,20}$/i.test(
  process.env.NEXT_PUBLIC_CLARITY_ID || "",
)
  ? process.env.NEXT_PUBLIC_CLARITY_ID
  : undefined;

const LINKEDIN_ID = /^\d{4,12}$/.test(
  process.env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID || "",
)
  ? process.env.NEXT_PUBLIC_LINKEDIN_PARTNER_ID
  : undefined;

export default function ThirdPartyAnalytics() {
  if (process.env.NODE_ENV !== "production") return null;

  return (
    <>
      {CLARITY_ID && (
        <Script
          id="ms-clarity"
          strategy="lazyOnload"
          dangerouslySetInnerHTML={{
            __html: `
              (function(c,l,a,r,i,t,y){
                c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
                t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
                y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
              })(window, document, "clarity", "script", "${CLARITY_ID}");
            `,
          }}
        />
      )}
      {LINKEDIN_ID && (
        <>
          <Script
            id="linkedin-insight"
            strategy="lazyOnload"
            dangerouslySetInnerHTML={{
              __html: `
                window._linkedin_partner_id = "${LINKEDIN_ID}";
                window._linkedin_data_partner_ids = window._linkedin_data_partner_ids || [];
                window._linkedin_data_partner_ids.push(window._linkedin_partner_id);
                (function(l){
                  if (!l){window.lintrk = function(a,b){window.lintrk.q.push([a,b])};
                  window.lintrk.q=[]}
                  var s = document.getElementsByTagName("script")[0];
                  var b = document.createElement("script");
                  b.type = "text/javascript";b.async = true;
                  b.src = "https://snap.licdn.com/li.lms-analytics/insight.min.js";
                  s.parentNode.insertBefore(b, s);
                })(window.lintrk);
              `,
            }}
          />
          <noscript>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              height="1"
              width="1"
              style={{ display: "none" }}
              alt=""
              src={`https://px.ads.linkedin.com/collect/?pid=${LINKEDIN_ID}&fmt=gif`}
            />
          </noscript>
        </>
      )}
    </>
  );
}
