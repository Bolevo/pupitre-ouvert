# Créer l'archive d'une partition pour Pupitre Ouvert

Pour une IA à qui quelqu'un a confié sa partition numérisée (PDF ou photos) : vous en faites une
**archive `.zip`** qu'il ajoutera dans [Pupitre Ouvert](https://bolevo.github.io/pupitre-ouvert/)
pour suivre la partition, écouter les voix et apprendre la sienne.

Ce texte est `docs/CREER.md` du dépôt [https://github.com/Bolevo/pupitre-ouvert](https://github.com/Bolevo/pupitre-ouvert). Si vous le lisez
à travers un outil qui résume les pages web, prenez l'original : il est dans le kit (ci-dessous),
et à [https://raw.githubusercontent.com/Bolevo/pupitre-ouvert/main/docs/CREER.md](https://raw.githubusercontent.com/Bolevo/pupitre-ouvert/main/docs/CREER.md).
(English version: [`CREATE.md`](CREATE.md).)

## Le but

Une archive que `pipeline/check_pack.py` déclare `OK`, et dont la musique est celle de la page.
Elle contient :

- la **musique** de chaque voix (notes, rythmes, paroles), et l'accompagnement quand la partition
  en a un ;
- les **pages** de la partition, nettoyées, avec la place de chaque mesure ;
- facultativement, une **fiche** : le texte chanté et sa traduction.

Le format est décrit dans [`ARCHIVE.md`](ARCHIVE.md). Ce qui fait la valeur de l'archive, dans
l'ordre : la justesse des voix, la lisibilité des pages, l'accompagnement. La personne apprend sa
partie à l'oreille sur cette archive : une note fausse s'y apprend aussi bien qu'une juste.

## Ce dont vous disposez

- **Le kit** : `git clone --depth 1 https://github.com/Bolevo/pupitre-ouvert`, ou
  [https://bolevo.github.io/pupitre-ouvert/kit.zip](https://bolevo.github.io/pupitre-ouvert/kit.zip)
  (2 Mo ; sans réseau, la personne peut vous le joindre). Puis
  `pip install -r pipeline/requirements.txt` (Python ≥ 3.10).
  Ne remplacez pas les outils par une lecture à l'œil nu. Si vous ne pouvez rien installer (pas de réseau),
  essayez-les quand même : les découpes, `heads.py` et `proofread.py` ne demandent que `numpy` et
  `opencv`, `check.py` et `audit.py` rien du tout (un PDF demande `pypdfium2` : sans lui, demandez des images). Si même les découpes sont impossibles, ou si vous ne
  pouvez pas ouvrir vos propres images, dites-le et arrêtez-vous : mieux vaut pas d'archive qu'une fausse.
- **Des scripts pour tout ce qui est mécanique** : préparer et nettoyer les pages, les découper
  pour la lecture, contrôler une transcription, la graver sous la page pour les comparer,
  compiler, construire et vérifier l'archive. Ils sont courts et lisibles ; chacun dit ce qu'il
  fait avec `--help`.
- **Deux exemples complets**, de la numérisation à l'archive :
  [`scores/locus-iste/`](../scores/locus-iste) (chœur a cappella) et
  [`scores/schubert-kyrie/`](../scores/schubert-kyrie) (soliste, chœur et piano). Chaque dossier
  garde sa table des mesures, sa transcription `src/*.cht` et sa fiche ;
  `python pipeline/publish.py locus-iste` en fait l'archive.

## Régler votre rythme

Lire une partition est difficile pour toute IA, et rien n'avertit d'une note fausse : elle a l'air aussi
sûre qu'une juste. Des essais de cette méthode, sur les mêmes trois pages (192 mesures de voix), ont
donné de 0 à 1 mesure fausse avec les modèles les plus puissants, de 3 à 9 avec un modèle intermédiaire, 101 avec
un modèle rapide, d'une traite. Ce même modèle rapide, par étapes, a laissé 4 ou 5 fautes sur la première
page au lieu de 18 ; et son archive à 101 fautes, relue par un modèle puissant, n'en avait plus.
Lue d'un seul regard, une page entière donne bien pire : un
[banc d'essai de novembre 2026](https://arxiv.org/abs/2611.17870) trouve encore plus de 50 % d'écart avec
la page, sur des partitions numérisées, chez les meilleurs modèles essayés. D'où les découpes et les
contrôles.

**Vous travaillez en autonomie** si vous êtes un modèle de premier rang avec un effort de réflexion
élevé : prenez la méthode comme elle vous convient, d'une traite.

**Vous travaillez par étapes** si vous êtes un modèle rapide ou économique (Luna, Haiku, Flash, mini…),
si votre effort est faible ou moyen, si vous ne le savez pas, ou si la personne le demande. Alors :

1. Une page à la fois, et sur cette page **un système à la fois** : ouvrez ses découpes
   (`work/img/crops.txt`), une image après l'autre, et écrivez ses mesures avant d'ouvrir les suivantes.
   N'écrivez jamais une mesure dont vous n'avez pas ouvert la découpe ; ne complétez jamais de mémoire,
   même une œuvre connue.
2. La page écrite, lancez les trois contrôles de l'étape 4 et **ouvrez chaque image de comparaison**,
   système par système. Corrigez.
3. Reprenez au zoom chaque mesure listée et chaque `# ?`, tranchez sur la page, corrigez. La page est finie
   quand `python pipeline/proofread.py scores/<id> --pages <page>` n'a plus rien à redire.
4. Dites en deux lignes où vous en êtes (page finie, mesures douteuses), arrêtez-vous, et continuez à la
   page suivante quand la personne vous le dit : un long travail fait d'une traite finit bâclé. Les
   voix d'abord, sur toutes les pages ; le clavier ensuite.
5. L'archive faite, conseillez à la personne de la faire relire dans une **nouvelle conversation**, par un
   modèle plus puissant si elle peut (section « Relire une archive ») : on ne voit pas ses propres fautes, et
   une seconde lecture faite à la suite de la première n'en est pas une. Ne dites jamais avoir relu ce que
   vous n'avez pas relu.

**La première page tranche.** Quel que soit votre modèle, faites le point après la première page
transcrite : si `heads.py` y liste plus de deux mesures vraiment fausses, ou si une comparaison en montre
autant, passez au travail par étapes. Si les erreurs persistent ainsi, dites-le à la personne : un modèle
plus puissant ou un effort plus élevé lui rendra mieux service qu'une archive fausse.

Pour tous : `OK` à la fin de `publish.py` dit que l'app sait ouvrir l'archive, **pas que les notes sont
justes**. Les lignes `REVIEW` qui le précèdent nomment les pages à reprendre.

Vous êtes libre de la méthode. Le chemin décrit ci-dessous a servi à transcrire des œuvres
entières pour chœur et piano : prenez-le tel quel, adaptez-le, ou faites autrement si cette
partition s'y prête mieux — lire les sources, modifier un script, en écrire un. Ce qui compte est
le résultat : une archive `OK` et une musique fidèle à la page.

Toutes les commandes se lancent depuis la racine du kit ; `<id>` est le nom du dossier de l'œuvre.

## Le chemin éprouvé

### 1. Les pages

```
python tools/source.py scores/<id> partition.pdf          # ou des photos, dans l'ordre : p1.jpg p2.jpg …
```

Écrit une image par page (`work/source/`), `work/pages.tsv` (image → numéro de page) et
`work/apercu.png` : toutes les images en petit, numérotées. Regardez-la. S'il y a une couverture,
des pages blanches ou d'autres morceaux, ou si la première page de musique porte un autre numéro
que 1, relancez : `--pages 3-8` garde ces images, `--first-page 12` donne à la première le numéro
imprimé sur la page, `--force` remplace. Ce numéro de page nomme tout ce qui suit
(`src/012.cht`, `p012…`) et c'est celui que l'app montre.

### 2. work.yaml

`scores/<id>/work.yaml` — titre et compositeur se lisent sur la première page :

```yaml
id: faure-cantique                 # = <id> : lettres, chiffres, tirets
title: "Cantique de Jean Racine"
composer: "G. Fauré"
staves: [S, A, T, B, PR, PL]       # les portées d'un système, de haut en bas
movements:
  - {file: mvt1.musicxml, id: mvt1, title: "Cantique de Jean Racine"}
lyrics:
  1: {id: fr, label: "Français", lang: fr}
```

`staves` : `S A T B` sont les voix, `PR PL` les deux mains du clavier ; a cappella, `[S, A, T, B]`
(autres cas : « Autres dispositions »). Un mouvement par morceau séparé (chacun recommence à la
mesure 1). Facultatifs : `notice` (édition, droits), `defaultPart`, et par mouvement `keys` et
`tempo` — voir [`ARCHIVE.md`](ARCHIVE.md#workyaml).

### 3. Les systèmes et les mesures

```
python tools/omr/pages.py --work scores/<id>
```

Nettoie chaque page, y trouve les systèmes, les portées et les barres de mesure, écrit
`work/measures.tsv` (les mesures de chaque système, d'où viennent tous les numéros) et les
découpes de lecture. Une ligne par page dit ce qui a été trouvé :
`p008: m1-13; 3 system(s) of 4 4 4 staves, measures 4 5 4`.

À vérifier sur `work/img/pNNN_overlay.png` (une image par page ; chaque barre en rouge, avec le
numéro de la mesure qu'elle ferme) : chaque système a-t-il son vrai nombre de mesures ? Les
numéros imprimés en début de système aident. Sinon, corrigez et relancez la même commande :

- **un compte faux** (une hampe prise pour une barre, une barre pâle manquée) : `systems` dans
  `work/measures.tsv`. Les pages sont renumérotées et les barres ajustées au compte (en orange,
  une barre prise parmi les traits douteux) ;
- **une barre qu'aucun ajustement ne trouve** : `work/bars.tsv`, une ligne `page  système  x`
  (séparés par des tabulations ; `x` se lit sur la règle graduée de l'overlay) ;
- **des portées mal réparties en systèmes** (la sortie dit `N system(s) of … staves`) : colonne
  `staves` de `work/pages.tsv`, par exemple `3,3,3,6` pour trois systèmes « soliste et piano »
  puis un système « chœur et piano » ;
- **une levée** : `first` = 0 sur la première page du mouvement ; un nouveau mouvement : colonne
  `movement` ; une page sans musique n'a pas de ligne.

### 4. La transcription

Un fichier `scores/<id>/src/NNN.cht` par page : un format texte, une ligne par voix et par
mesure, décrit dans [`CHT_FORMAT.md`](CHT_FORMAT.md) ; ce qui se lit mal et comment l'écrire est
dans [`TRANSCRIBE.md`](TRANSCRIBE.md).

**Sur quoi lire.** `work/img/crops.txt` liste les découpes, système par système :
`p008_s2_ch_m005-006.png` montre les voix du système 2 de la page 8, mesures 5 et 6 ;
`p008_s2_pf_m005-005.png`, le clavier. Chaque découpe porte en haut les numéros de mesure et dans
la marge la hauteur **réelle** de chaque ligne de portée et des premières lignes supplémentaires.
C'est une question de résolution : une page ou un système entier, vus par un modèle, sont réduits
au point qu'une tête sur la ligne et une tête dans l'interligne ne se distinguent plus, et ces
lectures-là sont celles qui ont laissé le plus de fautes lors des essais. `pNNN_sK.png`, le
système entier, sert de vue d'ensemble. Pour un doute :
`python tools/omr/zoom.py <page> <mesure> --staff T --work scores/<id>`.

Écrivez chaque système dès qu'il est lu : ce qui est écrit ne dépend plus des images. Une fois
`measures.tsv` établi, les pages sont indépendantes : si vous pouvez déléguer, elles se
transcrivent en parallèle, chacune avec ses découpes et ses contrôles.

**Trois contrôles**, à lancer page par page :

```
python pipeline/cht/check.py scores/<id> --pages <page>            # durées, syllabes, liaisons, tessitures
python pipeline/cht/heads.py scores/<id> --pages <page>            # les têtes de note de la page sont-elles à la hauteur écrite ?
python pipeline/cht/render.py scores/<id>/src/NNN.cht --compare    # work/render/NNN_cmp_sK.png, …_sK_pf.png
```

`check.py` trouve ce qui se compte. `heads.py` cherche les têtes de note sur l'image de la page
et liste les mesures où une note écrite n'a pas de tête à sa hauteur alors qu'il y en a une à un
ou deux degrés : `p10 m41 A: g3 written, the head stands 1 step higher (a3?)`. Ce sont des
endroits à relire au zoom, pas des verdicts ; il ne juge que les voix, et pas toutes les mesures.
`--compare` montre le reste : pour chaque système, chaque portée de la page avec, juste dessous,
la même portée gravée d'après votre texte, barres de mesure alignées. Une hauteur, un rythme ou
une syllabe qui diffèrent s'y voient en place. Regardez chaque image ; les lectures les moins
sûres sont les têtes sur lignes supplémentaires, les altérations et les silences des éditions
anciennes. Marquez `# ?` ce qui reste incertain.

`python pipeline/proofread.py scores/<id>` fait le point, page par page : erreurs de `check.py`, mesures
listées par `heads.py`, pages jamais comparées depuis leur dernière modification, doutes marqués. Une
mesure listée qui est juste, vue au zoom : `# checked` au bout de la ligne de la voix, elle n'est plus
comptée.

**L'accompagnement.** Quand la partition en a un, il fait partie de l'archive : l'app le joue
sous les voix, il donne le ton et le tempo. Un ordre qui marche bien : les voix de toute l'œuvre,
puis étapes 5 à 7 (l'archive est déjà utilisable), puis le clavier, et de nouveau 5 à 7. Sauf
demande de la personne, l'archive attendue a son accompagnement ; si vous devez vous arrêter aux
voix, dites-le en tête de votre message et proposez la suite. Une fois le clavier écrit,
`python pipeline/crosscheck.py <id>` liste les notes chantées que le clavier ne double pas :
autant d'endroits à relire, dans la voix et au clavier.

### 5. Compiler

```
python pipeline/cht/compile.py scores/<id>                # -> mvt1.musicxml, mvt2.musicxml…
```

### 6. Les pages de l'app

```
python tools/page_assets.py scores/<id>                   # -> pages/pNNN.webp + pages/pages.json
```

Les pages sont recadrées sur ce qui est imprimé, redressées et nettoyées (fond blanc, encre
rétablie), puis chaque mesure reçoit sa case (`--no-frame` garde les images entières).
`work/boxes/<id>_pNNN.png` montre le résultat tel que l'app l'aura : les cases des mesures, et en
couleur la portée de chaque voix. Regardez-en une ou deux. `WARN` signale un système dont les
barres n'ont pas pu être accordées à `measures.tsv` (même remède qu'à l'étape 3).

### 7. L'archive

```
python pipeline/publish.py <id>                           # -> packs/<id>.zip
```

La dernière ligne est le verdict sur le fichier : `OK`, `OK with N warning(s)` (à lire : une octave ou
une durée douteuse s'y signale) ou `FAILED` avec ce qu'il faut corriger. Les lignes `REVIEW page N` sont
le verdict sur la musique : des pages qui ne concordent pas avec l'imprimé, ou jamais comparées. Ne
remettez pas une archive qui en a sans les avoir reprises, ou sans le dire.

### 8. La fiche (facultative)

`scores/<id>/fiche.md` : le texte chanté, vers par vers, et sa traduction — format dans
[`ARCHIVE.md`](ARCHIVE.md#fichemd-facultative). Elle sert aussi à « Apprendre le texte ».
`python tools/fiche_data.py <id> --words` imprime, d'après l'archive construite, les faits utiles
pour l'écrire (tons, mesures, durées, paroles de chaque voix). Puis relancez l'étape 7.

## Remettre l'archive

Donnez `packs/<id>.zip` à la personne, avec :

- comment l'ajouter : ouvrir [https://bolevo.github.io/pupitre-ouvert/](https://bolevo.github.io/pupitre-ouvert/),
  liste des œuvres en haut à gauche → « Ajouter une partition (.zip)… » ;
- ce que l'archive couvre (pages, mouvements, voix, accompagnement) et ce qu'elle ne couvre pas
  encore ;
- ce qui a été vérifié, et comment : les pages dont vous avez regardé la comparaison, celles que
  vous n'avez pas regardées, les lignes `REVIEW` qui restent ;
- les passages incertains (`grep -n "# ?" scores/<id>/src/*.cht`), pour qu'elle les vérifie à
  l'écoute, partition en main ;
- comment signaler une erreur : dans l'app, le petit bouton « copier », à droite de celui de la
  fiche, met dans le presse-papiers l'endroit où elle se trouve (œuvre, mesure, page, notes) ;
  elle vous le colle, avec l'archive.

Une version plus complète, ou corrigée, remplace la précédente dans l'app (même `id`).

## Relire une archive

La personne vous confie une archive déjà faite, par vous ou par une autre IA, et demande de la vérifier.
Relisez-la comme si elle était fausse :

```
python pipeline/reopen.py chemin/vers/<oeuvre>.zip            # -> scores/<id>/, avec les images des pages
python pipeline/cht/check.py scores/<id>
python pipeline/cht/heads.py scores/<id>                      # les mesures où une tête n'est pas à la hauteur écrite
python pipeline/cht/render.py scores/<id>/src/NNN.cht --compare      # chaque page ; ouvrir chaque image
```

`heads.py` ne trouve qu'une partie des fautes (un essai : 28 mesures listées, 101 fausses) : son silence
ne prouve rien. Commencez par les mesures listées, puis regardez **toutes** les comparaisons, voix par voix : hauteur,
durée, altération, syllabe. Corrigez comme ci-dessous, refaites l'archive, et rendez-la avec la liste de
ce que vous avez changé (page, mesure, voix, avant et après) : rouvrez l'archive d'origine à part
(`reopen.py … --as avant`), `diff -ru scores/avant/src scores/<id>/src` la donne, paroles et clavier compris. S'il y a des erreurs à presque chaque
système, retranscrivez la page plutôt que de la rapiécer. Une archive sans `source/` ne se relit pas
ainsi : il faut la partition, et la transcrire.

## Corriger une archive

La personne revient avec une erreur : une note, un rythme, une parole. Il vous faut l'archive
(`.zip`) — celle qu'elle a reçue, ou celle que l'app enregistre (liste des œuvres → « Gérer mes
partitions… » → la flèche vers le bas). Elle porte ce dont elle est faite, dans son dossier
`source/` : la transcription, les tables, le MusicXML.

```
python pipeline/reopen.py chemin/vers/<oeuvre>.zip                      # -> scores/<id>/
python tools/omr/zoom.py <page> <mesure> --staff T --work scores/<id>   # la mesure sur la page, agrandie
# corriger scores/<id>/src/<page>.cht
python pipeline/cht/check.py scores/<id> --pages <page>
python pipeline/cht/render.py scores/<id>/src/<page>.cht --compare
python pipeline/cht/compile.py scores/<id>
python pipeline/publish.py <id>                                         # -> packs/<id>.zip   OK
```

- Le texte copié depuis l'app dit où regarder : la mesure, la page (le fichier `src/<page>.cht`),
  la voix, et les notes que l'archive contient à cette mesure, écrites comme dans la
  transcription (`c4` = do central, la durée en noires entre parenthèses).
- Un mouvement qui a un `order` dans `work.yaml` (reprises : `CHT_FORMAT.md`, « Ordre chanté ») est
  numéroté dans l'ordre chanté : l'`order` dit à quelle mesure imprimée correspond celle qu'on vous cite.
- La page fait foi : regardez la mesure (`zoom.py`) avant de changer une note. Ce que la personne
  entend faux peut être juste sur la page ; dites-le-lui alors.
- Une erreur de rythme décale ce qui suit : relisez la mesure entière et ses voisines, et
  comparez (`render.py --compare`).
- Le dossier rouvert a les pages de l'archive, pas la numérisation : les étapes 1, 3 et 6 ne s'y
  refont pas (les pages et leurs cases sont gardées telles quelles) ; les contrôles de l'étape 4
  y fonctionnent.
- **Un MusicXML corrigé par la personne** (dans MuseScore, par exemple, à partir de
  `source/mvtN.musicxml` de l'archive) : posez-le à la place de `scores/<id>/mvtN.musicxml`,
  ajoutez `source: musicxml` à ce mouvement dans `work.yaml` (`compile.py` ne l'écrasera plus),
  puis `publish.py`.
- **Une levée** dans une œuvre avec clavier, archive faite avant décembre 2026 : la levée durait une mesure
  entière à l'écoute ; recompilée, elle a sa vraie durée. Si la personne a enregistré sa voix sur ce
  mouvement, dites-lui que cet enregistrement sera décalé et qu'il faudra le refaire.
- La nouvelle archive garde l'`id` de l'œuvre : ajoutée dans l'app, elle remplace l'ancienne.
- Une archive sans `source/` (faite avant que les archives ne l'emportent, ou autrement) ne se
  rouvre pas : il faut le dossier `scores/<id>/` d'origine, ou transcrire de nouveau.

L'archive contient les images de la partition : elle est faite pour l'usage personnel de la
personne, pas pour être publiée si l'édition est protégée.

## Choix possibles

- **Une partie de l'œuvre** : les pages ou les mouvements dont la personne a besoin d'abord.
- **Un MusicXML existe déjà** (MuseScore, autre source) : posez-le en `mvtN.musicxml` et passez
  les étapes 4 et 5 ; ce qu'il doit contenir est dans [`ARCHIVE.md`](ARCHIVE.md).
- **Sans pages** : l'archive est valable sans `pages/` ; l'app montre alors la ligne de la voix.
- **Des reprises, un D.C., un couplet laissé de côté** : la transcription suit la page ; `order` dans
  `work.yaml` dit ce qui est chanté, dans l'ordre ([`CHT_FORMAT.md`](CHT_FORMAT.md), « Ordre chanté »).
- **Une longue introduction d'orchestre ou de piano** : `intro` dans `work.yaml` en fait un mouvement à
  part ([`ARCHIVE.md`](ARCHIVE.md#workyaml)).
- **Un accompagnement réduit** : la basse et les accords, quand le clavier entier ne se lit pas.
- **Un brouillon automatique** : `tools/omr/draft.py` (avec Audiveris) donne des hauteurs
  indicatives ; durées, voix et paroles restent à lire.

## Autres dispositions que « quatre voix et piano »

Les portées d'un système portent des noms : `S A T B` (voix), `PR PL` (clavier, main droite et
gauche). `staves` dans `work.yaml` dit celles d'un système de l'œuvre :

| Partition | `staves:` | Dans les fichiers `.cht` |
|---|---|---|
| Chœur SATB et piano | `[S, A, T, B, PR, PL]` | voix `S A T B`, clavier `PR PL` |
| Chœur SATB a cappella | `[S, A, T, B]` | pas de lignes `PR`/`PL` |
| Une voix et piano | `[S, PR, PL]` (ou `T`, `B`…) | `part S "Voix"` en en-tête |
| Deux voix et piano | `[S, A, PR, PL]` | `part S "Soprano"`, `part A "Alto"` |
| SAB et piano | `[S, A, B, PR, PL]` | voix `S A B` |
| TTBB, SSAA… | `[S, A, T, B]` | `part S "Ténor I"`, `part A "Ténor II"`… |
| Chœur sur 2 portées (S+A, T+B) | `[PR, PL]` | transcrire en `S A T B` ; les découpes sont celles d'un clavier |

Une page dont les systèmes diffèrent du reste (un soliste sur sa portée, le piano seul) : dans
`work/pages.tsv`, colonne `staves` pour le nombre de portées de chaque système (`3,3,3,6`) et
colonne `solo` pour leurs noms quand ce ne sont pas ceux de l'œuvre (`pipeline/cht/workdir.py`).
La marge des découpes suppose les clés habituelles (`S A` : sol ; `T` : sol octaviée ; `B` et
`PL` : fa) ; ailleurs, c'est la clé imprimée qui fait foi.

Le format CHT couvre quatre portées vocales et un clavier. Pour davantage (double chœur, orgue
avec pédalier, orchestre), produisez `mvtN.musicxml` par un autre moyen : les étapes 3, 6 et 7
restent les mêmes.

## Si un outil ne convient pas

Photos gondolées, pages pâles, mise en page inhabituelle : les scripts sont faits pour être lus
et adaptés. `measures.tsv` fait foi pour les mesures ; là où les barres ne se laissent ni
détecter ni placer, les cases sont réparties régulièrement et l'app fonctionne quand même. Un
défaut des outils ou de l'app se signale, ou se corrige, sur
[https://github.com/Bolevo/pupitre-ouvert/issues](https://github.com/Bolevo/pupitre-ouvert/issues).

## En une page

```
python tools/source.py scores/<id> partition.pdf      # regarder work/apercu.png
# écrire scores/<id>/work.yaml
python tools/omr/pages.py --work scores/<id>          # regarder work/img/pNNN_overlay.png ; corriger work/measures.tsv, relancer
# pour chaque page : écrire src/NNN.cht d'après les découpes de work/img/crops.txt, puis
python pipeline/cht/check.py scores/<id> --pages N
python pipeline/cht/heads.py scores/<id> --pages N
python pipeline/cht/render.py scores/<id>/src/NNN.cht --compare      # ouvrir chaque image
python pipeline/proofread.py scores/<id>              # ce qui reste à reprendre
python pipeline/cht/compile.py scores/<id>
python tools/page_assets.py scores/<id>
python pipeline/publish.py <id>                       # -> packs/<id>.zip   OK, et aucune ligne REVIEW
```
