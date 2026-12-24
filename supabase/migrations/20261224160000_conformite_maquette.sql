-- Conformité à la maquette (24/12/2026) : deux lectures pour la Vue détaillée. Aucune fonction
-- existante n'est modifiée, aucun chiffre déjà affiché ne change.

-- Part de chaque type de client dans le CA du même périmètre : les lignes de clients_par_type
-- (lots 6 et 8 ter), avec la formule de part de C45. CA total nul ou négatif : pas de part.
create function public.parts_type_client(p_periode text, p_jour date default null, p_aujourdhui date default null, p_du date default null)
returns table (
  disponible boolean, motif text, periode text, debut date, fin date, bloc text, ligne text, commercial_record_id text, nom text,
  client_rattache boolean, type_client text, ca numeric(12, 2), nb_clients integer, nb_transactions integer, part_pct numeric(12, 1), ordre integer
)
  language sql stable security invoker set search_path = ''
as $$
  select t.disponible, t.motif, t.periode, t.debut, t.fin, t.bloc, t.ligne, t.commercial_record_id, t.nom,
         t.client_rattache, t.type_client, t.ca, t.nb_clients, t.nb_transactions,
         public.pourcentage_1(t.ca, sum(t.ca) over (partition by t.bloc, t.ligne, t.commercial_record_id)), t.ordre
    from public.clients_par_type(p_periode, p_jour, p_aujourdhui, p_du) t
   order by t.ordre, t.nom, t.client_rattache desc, t.ca desc, t.type_client;
$$;

-- Appels sortants et décrochés (C3, C4) d'une suite de jours de Paris, bornes comprises : les mêmes
-- appels et les mêmes personnes que contacts_joints (C26), sans dédoublonner les numéros. Équipe et
-- freelances à part.
create function public.appels_periode(p_debut date, p_fin date)
returns table (bloc text, nb_appels integer, nb_decroches integer)
  language sql stable security invoker set search_path = ''
as $$
  with seuil as (
    select (select r.valeur from public.reglages r where r.cle = 'seuil_decroche_secondes') as secondes
  ),
  a as materialized (
    select public.bloc_activite(c.perimetre) as bloc, coalesce(x.duree_conversation > s.secondes, false) as decroche
      from seuil s
      cross join lateral public.appels_sortants(p_debut::timestamp at time zone 'Europe/Paris', (p_fin + 1)::timestamp at time zone 'Europe/Paris') x
      join public.airtable_commerciaux c on c.record_id = x.commercial_record_id
     where x.doublon_de is null and c.statut = 'actif'
  )
  select b.bloc, count(a.bloc)::int, (count(*) filter (where a.decroche))::int
    from (values ('equipe'), ('freelances')) b (bloc)
    left join a on a.bloc = b.bloc
   group by b.bloc;
$$;

revoke all on function
  public.parts_type_client(text, date, date, date),
  public.appels_periode(date, date)
from public, anon, authenticated, service_role;

grant execute on function
  public.parts_type_client(text, date, date, date),
  public.appels_periode(date, date)
to service_role;
