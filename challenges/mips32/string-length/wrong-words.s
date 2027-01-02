# fails: crocodile
.text
    move  $s0, $zero
next:
    lw    $t0, 0($a0)
    beq   $t0, $zero, done
    addiu $s0, $s0, 1
    addiu $a0, $a0, 4
    b     next
done:
