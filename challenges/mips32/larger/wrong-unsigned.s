# fails: a negative number
.text
    move  $t2, $t0
    bgeu  $t0, $t1, done
    move  $t2, $t1
done:
