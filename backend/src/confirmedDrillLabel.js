// The caller restricts c to the authorised activity. Only replace a generic, unedited
// provider name with the unique matching recording's label for this owner's drill.
export const confirmedDrillLabelJoin = `left join lateral (
  select min(s.label) as label
  from training.activity_component_metric_segment_links sl
  join training_load.metric_event_segments s on s.id = sl.metric_event_segment_id
  join training_load.metric_events e on e.id = s.event_id
  join training.activity_metric_event_links el on el.metric_event_id = e.id
  join training.activities a on a.id = el.activity_id
  where sl.activity_component_id = c.id and sl.link_status = 'confirmed'
    and el.activity_id = c.activity_id and el.link_status = 'confirmed'
    and s.segment_order = c.sort_order
    and e.source_external_id like 'team_session:%'
    and e.owner_scope = a.owner_scope
    and e.owner_team_id is not distinct from a.owner_team_id
    and e.owner_club_id is not distinct from a.owner_club_id
    and e.owner_user_id is not distinct from a.owner_user_id
  having count(*) = 1
) source_drill on c.origin = 'api_source' and c.component_type_key = 'drill'
  and c.name_snapshot = 'Drill ' || c.sort_order::text`;
