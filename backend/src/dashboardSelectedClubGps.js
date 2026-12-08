export const SELECTED_CLUB_GPS_RAW_KEYS = [
  "total_distance", "duration", "sprint_distance", "maximal_running_speed",
];

// The checked imported value carries the formula version and ordered input
// value IDs. These are system identities, independent of labels and club bindings.
export const SELECTED_CLUB_GPS_FORMULAS = {
  hmld_sum: ["sum", "high_power_zone_distance_25_60w_kg", "high_power_distance_60_75w_kg", "high_power_distance_75w_kg"],
  total_accelerations_decelerations: ["sum", "accelerations", "deccelerations"],
  exp_distance: ["sum", "high_power_distance_75w_kg", "high_power_distance_60_75w_kg"],
  total_burst_brakes: ["sum", "brake", "burst"],
  distance_per_minute: ["ratio", "total_distance", "duration"],
};

export const SELECTED_CLUB_GPS_KEYS = [
  ...SELECTED_CLUB_GPS_RAW_KEYS, ...Object.keys(SELECTED_CLUB_GPS_FORMULAS),
];
