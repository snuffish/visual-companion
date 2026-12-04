-- The reporting schema is not managed by Prisma: a nightly job fills it.
CREATE SCHEMA IF NOT EXISTS reporting;

CREATE TABLE reporting.daily_sales (
  day           date PRIMARY KEY,
  order_count   integer NOT NULL DEFAULT 0,
  revenue_cents integer NOT NULL DEFAULT 0
);

CREATE TABLE reporting.product_sales (
  day        date NOT NULL REFERENCES reporting.daily_sales (day),
  product_id integer NOT NULL,
  units      integer NOT NULL,
  PRIMARY KEY (day, product_id)
);
