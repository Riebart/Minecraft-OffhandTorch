#!/bin/bash

fname="$1"

f=$(ls -U1t ~/Downloads/ | head -n1)

mkdir -p `dirname "$fname"`
mv "../$f" "$fname"
