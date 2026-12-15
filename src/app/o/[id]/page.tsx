import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import {
  ORBSIE_SITE_ORIGIN,
  ORBSIE_SOCIAL_IMAGE,
} from "../../../lib/site-metadata";
import { readPublishedOrb } from "../../../lib/server/published-orb";
import { setOrbSession } from "../../../lib/orb-session";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const orb = await readPublishedOrb(id);
  if (!orb) notFound();
  const metadata = orb.metadata;
  const title = metadata?.title || "Published world";
  const creator = metadata?.creator || "Orbsie creator";
  const revision = orb.publishedRevision;
  const canonical = `${ORBSIE_SITE_ORIGIN}/o/${encodeURIComponent(id)}`;
  const description = metadata
    ? `Play ${title}, an interactive world by ${creator}. Published revision ${revision}.`
    : "Play a published interactive world on Orbsie.";
  return {
    title:
      revision === null
        ? `${title} | Orbsie`
        : `${title} — Revision ${revision} | Orbsie`,
    description,
    alternates: { canonical },
    robots: { index: true, follow: true },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: "Orbsie",
      type: "website",
      images: [
        {
          url: ORBSIE_SOCIAL_IMAGE,
          width: 1254,
          height: 1254,
          alt: "Orbsie little world mark",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ORBSIE_SOCIAL_IMAGE],
    },
  };
}

export default async function PublishedOrb({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const orb = await readPublishedOrb(id);
  if (!orb) notFound();
  const metadata = orb.metadata;
  const title = metadata?.title ?? "Published world";
  const creator = metadata?.creator ?? "Orbsie creator";
  const playUrl = setOrbSession(new URL(orb.publicUrl), id).href;

  return (
    <main className="published-orb">
      <header>
        <Link
          href="/"
          prefetch={false}
          aria-label="Orbsie home"
          className="wordmark"
        >
          <span className="brand-orb" />
        </Link>
        <div className="published-identity">
          {metadata?.thumbnail && (
            // A bounded inline PNG from this immutable release, not a remote image.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="published-thumbnail"
              src={metadata.thumbnail}
              alt={`Preview of ${title}`}
              width={80}
              height={45}
            />
          )}
          <div>
            <strong>{title}</strong>
            <span>By {creator}</span>
            <span>
              {orb.publishedRevision == null
                ? "Published world"
                : `Published revision ${orb.publishedRevision}`}
            </span>
          </div>
        </div>
        <nav className="published-actions" aria-label="World actions">
          {/* The game alone, without this frame, for phones and big screens. */}
          <a className="published-fullscreen" href={playUrl}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
            </svg>
            <span>Open full screen</span>
          </a>
          <Link className="primary small" href="/" prefetch={false}>
            Make your own
          </Link>
        </nav>
      </header>
      <iframe
        src={playUrl}
        title={`Play ${title}`}
        allow="fullscreen; gamepad"
        sandbox="allow-scripts allow-same-origin allow-pointer-lock"
      />
    </main>
  );
}
