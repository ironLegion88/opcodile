# fails: three numbers
.text
    move  $s0, $zero
    blez  $a1, done
next:
    lw    $t0, 0($a0)
    addu  $s0, $s0, $t0
    addiu $a0, $a0, 1
    addiu $a1, $a1, -1
    bgtz  $a1, next
done:
