# fails: the first is larger
.text
    move  $t2, $t0
    ble   $t0, $t1, done
    move  $t2, $t1
done:
