export function uniqueCatalogPlayers(teams) {
  const rows = (Array.isArray(teams) ? teams : []).flatMap(team =>
    Array.isArray(team?.players)
      ? team.players.map(player => ({...player, teamName: player.teamName || team.name}))
      : []
  );
  const lastIndexById = new Map();
  rows.forEach((player, index) => lastIndexById.set(String(player.id), index));

  // Keep the last row for each ID, matching the existing playersById map semantics.
  return rows.filter((player, index) => lastIndexById.get(String(player.id)) === index);
}
