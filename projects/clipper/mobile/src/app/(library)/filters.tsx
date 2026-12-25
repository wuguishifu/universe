import { Image } from 'expo-image';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import {
  useGameIcons,
  useLibraryFilters,
  type ValidLibraryView,
} from '@projects/clipper-client';

import { categoryLabel } from '../../modules/library/category-label';
import {
  hasFilters,
  NO_FILTERS,
  useLibraryView,
} from '../../modules/library/library-view';
import { useColors } from '../../modules/theme';
import { ControlRow, Row, RowGroup } from '../../modules/ui/rows';
import { Button, Loading } from '../../modules/ui/ui';

/** What the library is narrowed to and its order, as a sheet over it. Each change applies at once. */
export default function FiltersScreen() {
  const colors = useColors();
  const { view, change } = useLibraryView();
  const query: ValidLibraryView = { ...view, page: 1 };
  const filters = useLibraryFilters(query);
  // What's picked stays listed even with no clips left in it, so it can be unpicked.
  const games = [...(filters.data?.games ?? [])];
  if (view.game !== undefined && !games.some((g) => g.game === view.game)) {
    games.push({ game: view.game, count: 0 });
  }
  const categories = [...(filters.data?.categories ?? [])];
  if (
    view.category !== undefined &&
    !categories.some((c) => c.category === view.category)
  ) {
    categories.push({ category: view.category, count: 0 });
  }
  const icons = useGameIcons(games.map(({ game }) => game));

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>Filters</Text>
        <Button
          variant="plain"
          title="Reset"
          disabled={!hasFilters(view)}
          onPress={() => change(NO_FILTERS)}
        />
      </View>

      {view.q === undefined ? (
        <RowGroup title="Sort">
          <Row
            label="Newest first"
            selected={view.order === 'desc'}
            onPress={() => change({ order: 'desc' })}
          />
          <Row
            label="Oldest first"
            selected={view.order === 'asc'}
            onPress={() => change({ order: 'asc' })}
          />
        </RowGroup>
      ) : (
        // A search comes best match first, so it has no order to pick.
        <RowGroup title="Search">
          <ControlRow
            label="Exact words"
            description="Only clips with this text in their title or in what's said, not ones that match by meaning."
          >
            <Switch
              accessibilityLabel="Exact words"
              value={view.exact ?? false}
              onValueChange={(exact) => change({ exact: exact || undefined })}
            />
          </ControlRow>
        </RowGroup>
      )}

      {filters.isPending ? (
        <Loading />
      ) : filters.data === undefined ? (
        <View style={styles.failed}>
          <Text style={{ color: colors.muted }}>
            Couldn&apos;t load your games and categories.
          </Text>
          <Button
            variant="plain"
            title="Try again"
            onPress={() => void filters.refetch()}
          />
        </View>
      ) : (
        <>
          <RowGroup title="Category">
            <Row
              label="All categories"
              selected={view.category === undefined}
              onPress={() => change({ category: undefined })}
            />
            {categories.map(({ category, count }) => (
              <Row
                key={category}
                label={categoryLabel(category)}
                selected={view.category === category}
                trailing={<Count count={count} />}
                onPress={() => change({ category })}
              />
            ))}
          </RowGroup>
          <RowGroup title="Game">
            <Row
              label="All games"
              selected={view.game === undefined}
              onPress={() => change({ game: undefined })}
            />
            {games.map(({ game, count }) => (
              <Row
                key={game}
                label={game}
                selected={view.game === game}
                leading={
                  <Image
                    source={icons.get(game)}
                    style={[styles.icon, { backgroundColor: colors.border }]}
                  />
                }
                trailing={<Count count={count} />}
                onPress={() => change({ game })}
              />
            ))}
          </RowGroup>
        </>
      )}
    </ScrollView>
  );
}

/** How many clips an option has, within the other filter. */
function Count({ count }: { count: number }) {
  const colors = useColors();
  return (
    <Text style={[styles.count, { color: colors.muted }]}>
      {count.toLocaleString()}
    </Text>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 48, gap: 24 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { fontSize: 22, fontWeight: '700' },
  failed: { alignItems: 'center' },
  icon: { width: 24, height: 24, borderRadius: 5 },
  count: { fontSize: 15, fontVariant: ['tabular-nums'] },
});
