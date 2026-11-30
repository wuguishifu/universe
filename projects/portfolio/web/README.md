# portfolio-web

Portfolio website (Next.js + Prismic).

To add a drop shadow to an image (needs ImageMagick):

```sh
magick input.png \( +clone -background black -shadow 50x50+0+30 \) +swap -background transparent -layers merge +repage output.png
```
