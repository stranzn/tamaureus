-- Songs without a cover got a picture of a note as if it was their own. Without it, the app
-- knows that they have none. These are the three versions of that picture
UPDATE tracks SET artwork_id = NULL WHERE artwork_id IN (
    SELECT id FROM artworks WHERE hash IN (
        'ae4060c3c07652cc3f83d4a32956b939ae62f023eff6acaf079eee53ee3e8dc0',
        '05220c1c867b7dcbac2b3b0a98b13705e674727c5c7604966d15501609ad8e43',
        'ab5dfdab60a6e47c4a97bcabb3f1964dd243f59f9836b5e40cbd15ab4466ed49'
    )
);
DELETE FROM artworks WHERE NOT EXISTS (SELECT 1 FROM tracks WHERE artwork_id = artworks.id);
