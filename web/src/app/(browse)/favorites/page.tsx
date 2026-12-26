import { FavoritesPage } from '@/features/favorites/FavoritesPage'

export default async function Page({ searchParams }: PageProps<'/favorites'>) {
  const { id } = await searchParams
  return <FavoritesPage id={(Array.isArray(id) ? id[0] : id) ?? null} />
}
