-- Remove the retired Realm Review and Reader Rating systems.
-- These tables contained no rows at the time of removal.
drop function if exists public.get_nocterra_realm_metrics(text);
drop table if exists public.realm_reviews;
drop table if exists public.realm_ratings;
