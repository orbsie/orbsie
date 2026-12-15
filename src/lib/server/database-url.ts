const LEGACY_STRICT_SSL_MODE = /([?&])sslmode=(prefer|require|verify-ca)(?=&|#|$)/;

/**
 * pg 8 already treats sslmode=prefer, require and verify-ca as verify-full,
 * and warns about it at every cold start. pg 9 will give those modes weaker
 * libpq semantics. Naming verify-full keeps today's certificate checks
 * after that upgrade and keeps production error logs free of the notice.
 * A URL that opts into libpq semantics is left exactly as written.
 */
export function strictDatabaseUrl(url: string) {
  if (/[?&]uselibpqcompat=true(?=&|#|$)/.test(url)) return url;
  return url.replace(LEGACY_STRICT_SSL_MODE, "$1sslmode=verify-full");
}
